import { linearEventSchemas } from '@tasuke/contracts';
import type { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { isAuditedKey } from '../../audit/domain/audit-entry.js';

/**
 * The audit gate of `audit-contract-keys.spec.ts`, for the Linear events: each contract is a strict object, and every key the audit trail keeps is bounded
 * so free text never reaches it (ADR-0021, golden rule 7). Kept beside the context until the shared gate lists `linearEventSchemas` too.
 */
const FREE_TEXT = 'Jane Doe <jane@example.test> wrote: please call me';

interface ObjectSchema {
  readonly shape?: Record<string, z.ZodType>;
  readonly def?: { readonly type?: string; readonly catchall?: { readonly def?: { readonly type?: string } } };
}

const entries = Object.entries(linearEventSchemas) as Array<[string, z.ZodType]>;

describe('the Linear event contracts (ADR-0124 §1)', () => {
  it.each(entries)('%s is a strict object', (_, schema) => {
    const { def, shape } = schema as unknown as ObjectSchema;
    expect(def?.type).toBe('object');
    expect(shape).toBeDefined();
    expect(def?.catchall?.def?.type).toBe('never');
  });

  const audited = entries.flatMap(([type, schema]) =>
    Object.entries((schema as unknown as ObjectSchema).shape ?? {})
      .filter(([key]) => isAuditedKey(key, type))
      .map(([key, field]) => [`${type}.${key}`, field] as const),
  );

  it('audits the connection, the workspace and the reason', () => {
    expect(audited.map(([name]) => name)).toEqual(['linear.connected.connectionId', 'linear.connected.workspaceId', 'linear.disconnected.connectionId', 'linear.disconnected.workspaceId', 'linear.disconnected.reason', 'linear.connection-revoked.connectionId', 'linear.connection-revoked.workspaceId']);
  });

  it.each(audited)('%s refuses free text', (_, field) => {
    expect(field.safeParse(FREE_TEXT).success).toBe(false);
  });
});
