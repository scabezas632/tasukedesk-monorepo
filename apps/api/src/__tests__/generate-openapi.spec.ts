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

  it('is deterministic: two runs are byte-identical', async () => {
    expect(await generateOpenApi()).toBe(await generateOpenApi());
  });
});
