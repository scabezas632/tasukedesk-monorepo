import { Controller, Get } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { healthStatusSchema } from '@tasuke/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/configure-app.js';
import { ApiOk } from '../src/shared/infrastructure/http/openapi/api-ok.decorator.js';

@Controller({ path: 'probe-leak', version: '1' })
class LeakyController {
  @Get()
  @ApiOk(healthStatusSchema)
  leak(): Record<string, unknown> {
    return { status: 'ok', customerEmail: 'canary-1@example.test' };
  }
}

describe('ApiOk response allowlist', () => {
  let app: INestApplication;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
      controllers: [LeakyController],
    }).compile();
    app = moduleRef.createNestApplication({ logger: false });
    configureApp(app);
    await app.init();
  });

  afterAll(async () => {
    await app.close();
  });

  it('strips fields the response schema does not declare', async () => {
    const res = await request(app.getHttpServer()).get('/v1/probe-leak').expect(200);
    expect(res.body).toEqual({ status: 'ok' });
  });
});
