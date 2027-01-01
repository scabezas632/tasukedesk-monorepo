import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface Operation {
  readonly deprecated?: boolean;
  readonly responses: Record<string, unknown>;
}

/** The committed document (CI regenerates it and fails on any drift), as SDK consumers read it. */
const document = JSON.parse(readFileSync(new URL('../../../../../openapi.json', import.meta.url), 'utf8')) as { paths: Record<string, Record<string, Operation>> };

describe('the legacy notice settings in OpenAPI (ADR-0085 §9)', () => {
  it.each(['/v1/products/{productId}/acknowledgement', '/v1/products/{productId}/escalation-notice'])('marks %s deprecated, its PUT answering 410 and no longer 204', (path) => {
    const operations = document.paths[path];
    expect(operations?.['get']?.deprecated).toBe(true);
    expect(operations?.['put']?.deprecated).toBe(true);
    expect(Object.keys(operations?.['put']?.responses ?? {})).toContain('410');
    expect(Object.keys(operations?.['put']?.responses ?? {})).not.toContain('204');
  });
});

describe('the report of the time in status in OpenAPI (ADR-0192 §8: its dashboards replaced it)', () => {
  it('marks its role and its figures deprecated, and answers 410 to who sets the role, no longer 204', () => {
    const [role, figures] = [document.paths['/v1/products/{productId}/time-in-status-report'], document.paths['/v1/products/{productId}/time-in-status-metrics']];
    expect([role?.['get']?.deprecated, role?.['put']?.deprecated, figures?.['get']?.deprecated]).toEqual([true, true, true]);
    expect(Object.keys(role?.['put']?.responses ?? {})).toContain('410');
    expect(Object.keys(role?.['put']?.responses ?? {})).not.toContain('204');
  });
});
