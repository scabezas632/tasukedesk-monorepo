import { describe, expect, it } from 'vitest';
import { generateOpenApi } from '../generate-openapi.js';

describe('generateOpenApi', () => {
  it('documents the health endpoint with the HealthStatus component, without infrastructure', async () => {
    const document = JSON.parse(await generateOpenApi()) as {
      paths: Record<string, { get: { responses: Record<string, { content: Record<string, { schema: unknown }> }> } }>;
      components: { schemas: Record<string, unknown> };
    };
    expect(document.paths['/v1/health']?.get.responses['200']?.content['application/json']?.schema).toEqual({
      $ref: '#/components/schemas/HealthStatus',
    });
    expect(document.components.schemas).toHaveProperty('HealthStatus');
  });

  it('documents the readiness endpoint with its 503 problem response', async () => {
    const document = JSON.parse(await generateOpenApi()) as {
      paths: Record<string, { get: { operationId: string; responses: Record<string, { content: Record<string, { schema: unknown }> }> } }>;
      components: { schemas: Record<string, unknown> };
    };
    const ready = document.paths['/v1/health/ready']?.get;
    expect(ready?.operationId).toBe('readinessReady');
    expect(ready?.responses['200']?.content['application/json']?.schema).toEqual({ $ref: '#/components/schemas/ReadinessStatus' });
    expect(Object.keys(ready?.responses['503']?.content ?? {})).toEqual(['application/problem+json']);
    expect(document.components.schemas).toHaveProperty('ReadinessStatus');
  });

  it('needs neither a database nor MONGODB_URI', async () => {
    const saved = process.env['MONGODB_URI'];
    delete process.env['MONGODB_URI'];
    try {
      await expect(generateOpenApi()).resolves.toContain('/v1/health/ready');
    } finally {
      if (saved !== undefined) process.env['MONGODB_URI'] = saved;
    }
  });

  it.each([['an empty'], ['a blank']])('treats %s MONGODB_URI like a missing one and restores it afterwards', async (kind) => {
    const saved = process.env['MONGODB_URI'];
    const value = kind === 'an empty' ? '' : '   ';
    process.env['MONGODB_URI'] = value;
    try {
      await expect(generateOpenApi()).resolves.toContain('/v1/health/ready');
      expect(process.env['MONGODB_URI']).toBe(value);
    } finally {
      if (saved === undefined) delete process.env['MONGODB_URI'];
      else process.env['MONGODB_URI'] = saved;
    }
  });

  it('keeps a real MONGODB_URI untouched', async () => {
    const saved = process.env['MONGODB_URI'];
    process.env['MONGODB_URI'] = 'mongodb://127.0.0.1:1/real';
    try {
      await generateOpenApi();
      expect(process.env['MONGODB_URI']).toBe('mongodb://127.0.0.1:1/real');
    } finally {
      if (saved === undefined) delete process.env['MONGODB_URI'];
      else process.env['MONGODB_URI'] = saved;
    }
  });

  it('is deterministic: two runs are byte-identical', async () => {
    expect(await generateOpenApi()).toBe(await generateOpenApi());
  });
});
