import { Controller, Delete, Get, Post } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { healthStatusSchema } from '@tasuke/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { configureApp } from '../../../../../configure-app.js';
import { ApiNoContent } from '../api-no-content.decorator.js';
import { ApiOk } from '../api-ok.decorator.js';
import { ApiProblems } from '../api-problems.decorator.js';
import { ApiRateLimited } from '../api-rate-limited.decorator.js';
import { createOpenApiDocument, serializeOpenApi, sortKeysDeep } from '../create-openapi-document.js';

const widgetSchema = z.object({ id: z.string(), size: z.number() }).meta({ id: 'Widget' });

@Controller({ path: 'widgets', version: '1' })
class WidgetsController {
  @Get()
  @ApiOk(z.array(widgetSchema))
  @ApiProblems(404)
  list(): never[] {
    return [];
  }

  @Post()
  @ApiOk(widgetSchema, { status: 201 })
  @ApiProblems(404, 409, 422)
  create(): never {
    throw new Error('not called');
  }

  @Get('health')
  @ApiOk(healthStatusSchema)
  health(): { status: 'ok' } {
    return { status: 'ok' };
  }

  @Delete(':id')
  @ApiNoContent({ description: 'The widget is gone' })
  @ApiProblems(404)
  remove(): void {
    // a command with nothing to answer
  }

  @Post('knock')
  @ApiOk(widgetSchema)
  @ApiProblems(401)
  @ApiRateLimited()
  knock(): never {
    throw new Error('not called');
  }
}

type Doc = ReturnType<typeof createOpenApiDocument>;

describe('OpenAPI document', () => {
  let app: NestExpressApplication;
  let doc: Doc;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [WidgetsController] }).compile();
    app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
    configureApp(app);
    await app.init();
    doc = createOpenApiDocument(app);
  });

  afterAll(async () => {
    await app.close();
  });

  const responses = (path: string, method: 'get' | 'post') =>
    (doc.paths[path]?.[method]?.responses ?? {}) as Record<string, { content?: Record<string, { schema: unknown }> }>;

  it('is an OpenAPI 3.0 document', () => {
    expect(doc.openapi).toMatch(/^3\.0\./);
  });

  it('turns .meta({ id }) schemas into named components referenced with $ref', () => {
    expect(doc.components?.schemas).toHaveProperty('Widget');
    expect(doc.components?.schemas).toHaveProperty('HealthStatus');
    expect(responses('/v1/widgets/health', 'get')['200']?.content?.['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/HealthStatus',
    });
  });

  it('documents ApiOk with its status and an array of a named schema', () => {
    expect(responses('/v1/widgets', 'get')['200']?.content?.['application/json']?.schema).toEqual({
      type: 'array',
      items: { $ref: '#/components/schemas/Widget' },
    });
    expect(Object.keys(responses('/v1/widgets', 'post'))).toContain('201');
  });

  it('documents ApiProblems as application/problem+json with ProblemDetails', () => {
    const post = responses('/v1/widgets', 'post');
    expect(Object.keys(post['404']?.content ?? {})).toEqual(['application/problem+json']);
    expect(post['404']?.content?.['application/problem+json']?.schema).toEqual({
      $ref: '#/components/schemas/ProblemDetails',
    });
    expect(post['409']?.content?.['application/problem+json']?.schema).toEqual({
      $ref: '#/components/schemas/ProblemDetails',
    });
    expect(doc.components?.schemas).toHaveProperty('ProblemDetails');
  });

  it('uses ValidationProblemDetails for 422', () => {
    expect(responses('/v1/widgets', 'post')['422']?.content?.['application/problem+json']?.schema).toEqual({
      $ref: '#/components/schemas/ValidationProblemDetails',
    });
    expect(doc.components?.schemas).toHaveProperty('ValidationProblemDetails');
  });

  it('names operations <controller><Method> so generated SDK functions read well', () => {
    expect(doc.paths['/v1/widgets']?.get?.operationId).toBe('widgetsList');
    expect(doc.paths['/v1/widgets']?.post?.operationId).toBe('widgetsCreate');
  });

  it('keeps success responses on application/json', () => {
    expect(Object.keys(responses('/v1/widgets', 'post')['201']?.content ?? {})).toEqual(['application/json']);
  });

  // RFC 6585: a door that counts says so. The 429 is a problem like every failure, and it tells the client when to come back (RFC 9110 `Retry-After`, whole seconds).
  describe('ApiRateLimited', () => {
    it('documents a 429 as a problem with the Retry-After header, next to the problems of the route', () => {
      const knock = responses('/v1/widgets/knock', 'post') as Record<string, { content?: Record<string, { schema: unknown }>; headers?: Record<string, { description?: string; schema?: unknown }> }>;
      expect(Object.keys(knock).sort()).toEqual(['200', '401', '429']);
      expect(Object.keys(knock['429']?.content ?? {})).toEqual(['application/problem+json']);
      expect(knock['429']?.content?.['application/problem+json']?.schema).toEqual({ $ref: '#/components/schemas/ProblemDetails' });
      expect(knock['429']?.headers?.['Retry-After']).toMatchObject({ schema: { type: 'integer', minimum: 1 } });
      expect(knock['429']?.headers?.['Retry-After']?.description).toContain('seconds');
    });
  });

  // A command that has nothing to say (a role granted, an agent deactivated) answers 204: the document says so, with no body, and the route really sends none.
  describe('ApiNoContent', () => {
    const removal = () => (doc.paths['/v1/widgets/{id}']?.['delete']?.responses ?? {}) as Record<string, { description?: string; content?: unknown }>;

    it('documents a 204 with its description and no content, next to the problems of the route', () => {
      expect(Object.keys(removal()).sort()).toEqual(['204', '404']);
      expect(removal()['204']).toEqual({ description: 'The widget is gone' });
    });

    it('answers 204 with an empty body', async () => {
      const res = await request(app.getHttpServer()).delete('/v1/widgets/7');
      expect([res.status, res.text, res.headers['content-type']]).toEqual([204, '', undefined]);
    });
  });
});

describe('serializeOpenApi', () => {
  it('sorts keys recursively and ends with a newline', () => {
    const text = serializeOpenApi({ b: 1, a: { d: [{ z: 1, y: 2 }], c: 1 } } as never);
    expect(text).toBe(
      '{\n  "a": {\n    "c": 1,\n    "d": [\n      {\n        "y": 2,\n        "z": 1\n      }\n    ]\n  },\n  "b": 1\n}\n',
    );
  });

  it('is independent of key insertion order', () => {
    expect(JSON.stringify(sortKeysDeep({ b: 1, a: 2 }))).toBe(JSON.stringify(sortKeysDeep({ a: 2, b: 1 })));
  });
});
