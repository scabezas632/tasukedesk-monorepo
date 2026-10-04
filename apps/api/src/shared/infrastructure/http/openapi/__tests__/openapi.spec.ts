import { Controller, Get, Post } from '@nestjs/common';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { healthStatusSchema } from '@tasuke/contracts';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { configureApp } from '../../../../../configure-app.js';
import { ApiOk } from '../api-ok.decorator.js';
import { ApiProblems } from '../api-problems.decorator.js';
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
}

type Doc = ReturnType<typeof createOpenApiDocument>;

describe('OpenAPI document', () => {
  let app: INestApplication;
  let doc: Doc;

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({ controllers: [WidgetsController] }).compile();
    app = moduleRef.createNestApplication({ logger: false });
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
