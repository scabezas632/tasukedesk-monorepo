import { Body, Controller, Get, Post, UnauthorizedException } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { problemDetailsSchema, validationProblemDetailsSchema } from '@tasuke/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { ConcurrencyError } from '../src/shared/kernel/domain-error.js';
import { Err } from '../src/shared/kernel/result.js';
import { orProblem } from '../src/shared/infrastructure/http/or-problem.js';
import { PROBLEM_TYPE_BASE_URI } from '../src/shared/infrastructure/http/problem-type-base-uri.js';

const PII_CANARY = 'canary-1@example.test';
const bodySchema = z.strictObject({ profile: z.object({ color: z.enum(['red', 'blue']) }) });

@Controller({ path: 'probe', version: '1' })
class ProbeController {
  @Get('domain')
  domain(): never {
    return orProblem(Err(new ConcurrencyError('Ticket', 't-1')));
  }

  @Get('boom')
  boom(): never {
    throw new Error(`secret internal detail with ${PII_CANARY}`);
  }

  @Get('guard')
  guard(): never {
    throw new UnauthorizedException('raw framework text', { errorCode: 'AUTHENTICATION_REQUIRED' });
  }

  @Post('validated')
  validated(@Body({ schema: bodySchema }) body: z.infer<typeof bodySchema>): { ok: true } {
    void body;
    return { ok: true };
  }
}

describe('Problem Details over HTTP', () => {
  let app: INestApplication;
  const baseUri = 'https://desk.example.com/problems';

  beforeAll(async () => {
    // Overriding the provider keeps the test independent of (and harmless to) the process environment.
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [ProbeController],
    })
      .overrideProvider(PROBLEM_TYPE_BASE_URI)
      .useValue(baseUri)
      .compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('answers an unknown route as an about:blank 404 problem', async () => {
    const res = await request(app.getHttpServer()).get('/v1/nope?email=' + PII_CANARY).expect(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(res.body)).toMatchObject({
      type: 'about:blank',
      title: 'Not Found',
      status: 404,
      instance: '/v1/nope',
    });
    expect(JSON.stringify(res.body)).not.toContain('canary-1');
  });

  it('answers a domain Err as a typed problem with its table status', async () => {
    const res = await request(app.getHttpServer()).get('/v1/probe/domain').expect(409);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(problemDetailsSchema.parse(res.body)).toMatchObject({
      type: `${baseUri}/concurrent-modification`,
      title: 'Concurrent modification',
      status: 409,
      code: 'CONCURRENT_MODIFICATION',
      instance: '/v1/probe/domain',
    });
  });

  it('hides the cause of an unexpected fault', async () => {
    const res = await request(app.getHttpServer()).get('/v1/probe/boom').expect(500);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({ type: 'about:blank', title: 'Internal Server Error', status: 500 });
    expect(res.body.detail).toBe('An unexpected error occurred');
    expect(JSON.stringify(res.body)).not.toContain('secret internal detail');
    expect(JSON.stringify(res.body)).not.toContain('canary-1');
  });

  it('reports validation failures as 422 with JSON pointers and no echoed input', async () => {
    const res = await request(app.getHttpServer())
      .post('/v1/probe/validated')
      .send({ profile: { color: PII_CANARY } })
      .expect(422);
    expect(res.headers['content-type']).toContain('application/problem+json');
    const problem = validationProblemDetailsSchema.parse(res.body);
    expect(problem.errors[0]?.pointer).toBe('#/profile/color');
    expect(problem).toMatchObject({ type: `${baseUri}/validation-failed`, code: 'VALIDATION_FAILED', status: 422 });
    expect(JSON.stringify(res.body)).not.toContain('canary-1');
  });

  it('answers malformed JSON as an about:blank 400 problem', async () => {
    const res = await request(app.getHttpServer())
      .post('/v1/probe/validated')
      .set('Content-Type', 'application/json')
      .send('{"profile": ')
      .expect(400);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({ type: 'about:blank', title: 'Bad Request', status: 400 });
  });

  it('uses the errorCode of a Nest exception as problem code without the framework text', async () => {
    const res = await request(app.getHttpServer()).get('/v1/probe/guard').expect(401);
    expect(res.headers['content-type']).toContain('application/problem+json');
    expect(res.body).toMatchObject({
      type: `${baseUri}/authentication-required`,
      title: 'Unauthorized',
      code: 'AUTHENTICATION_REQUIRED',
    });
    expect(JSON.stringify(res.body)).not.toContain('raw framework text');
  });

  it('answers a wrong method on an existing path as a problem (Nest answers 404, not 405)', async () => {
    const res = await request(app.getHttpServer()).delete('/v1/probe/domain').expect(404);
    expect(res.headers['content-type']).toContain('application/problem+json');
  });
});
