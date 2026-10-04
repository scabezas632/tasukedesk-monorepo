import { identityEventSchemas, productsEventSchemas, productsStatusEventSchemas, productsTopicEventSchemas, productsWorkflowEventSchemas } from '@tasuke/contracts';
import type { z } from 'zod';
import { describe, expect, it } from 'vitest';
import { isAuditedKey } from '../domain/audit-entry.js';

/**
 * The audit allowlist is by key NAME and global: a key audited for one event is audited for every event that carries
 * it. That is safe only while no event declares such a key as free text. This test is the gate: every key the audit
 * trail would keep must be bounded (an id, an enum, a number, a flag, a pattern) by the contract of EVERY event that
 * declares it, so adding `status: z.string()` to some future event fails here instead of leaking text into the trail.
 */
const FREE_TEXT = 'Jane Doe <jane@example.test> wrote: please call me';

const registries: Record<string, { shape: Record<string, z.ZodType> }> = {
  ...identityEventSchemas,
  ...productsEventSchemas,
  ...productsStatusEventSchemas,
  ...productsWorkflowEventSchemas,
  ...productsTopicEventSchemas,
};

const audited = Object.entries(registries).flatMap(([eventType, schema]) =>
  Object.entries(schema.shape)
    .filter(([key]) => isAuditedKey(key))
    .map(([key, field]) => [eventType, key, field] as const),
);

describe('audited payload keys are bounded by every event contract that declares them (ADR-0021, golden rule 7)', () => {
  it('finds the audited keys of the event contracts (guards against a broken traversal)', () => {
    expect(audited.length).toBeGreaterThan(20);
    expect(audited.map(([, key]) => key)).toEqual(expect.arrayContaining(['agentId', 'role', 'level', 'from', 'to', 'prefix', 'provider', 'statusCategory', 'count', 'statusId', 'topicId', 'workflowId']));
  });

  it.each(audited.map(([eventType, key, field]) => [`${eventType}.${key}`, field] as const))('%s refuses free text', (_, field) => {
    expect(field.safeParse(FREE_TEXT).success).toBe(false);
  });
});
