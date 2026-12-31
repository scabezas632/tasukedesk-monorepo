import {
  analyticsEventSchemas, automationsEventSchemas, bulletinsEventSchemas, cannedResponsesEventSchemas, contactsEventSchemas, escalationsEventSchemas, identityEventSchemas, installationEventSchemas, knowledgeEventSchemas, linearEventSchemas, mcpEventSchemas, notificationsEventSchemas, privacyEventSchemas, productsCustomFieldEventSchemas, productsEventSchemas, productsStatusEventSchemas, productsTagEventSchemas, productsTopicEventSchemas, productsWorkflowEventSchemas, ticketingEventSchemas,
} from '@tasuke/contracts';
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

const registries: Record<string, z.ZodType> = {
  ...analyticsEventSchemas,
  ...contactsEventSchemas,
  ...identityEventSchemas,
  ...productsEventSchemas,
  ...productsStatusEventSchemas,
  ...productsWorkflowEventSchemas,
  ...productsTopicEventSchemas,
  ...productsCustomFieldEventSchemas,
  ...productsTagEventSchemas,
  ...ticketingEventSchemas,
  ...escalationsEventSchemas,
  ...installationEventSchemas,
  ...cannedResponsesEventSchemas,
  ...automationsEventSchemas,
  ...mcpEventSchemas,
  ...linearEventSchemas,
  ...notificationsEventSchemas,
  ...knowledgeEventSchemas,
  ...bulletinsEventSchemas,
  ...privacyEventSchemas,
};

interface ObjectSchema {
  readonly shape?: Record<string, z.ZodType>;
  readonly def?: { readonly type?: string; readonly catchall?: { readonly def?: { readonly type?: string } } };
}

/**
 * The traversal below reads `.shape`, which only an object schema has. A contract that is a union, a pipe or anything else
 * would be skipped by a lenient read (and its keys never gated) or crash the file with an unrelated TypeError, so the
 * assumption is checked and named instead.
 */
function shapeOf(eventType: string, schema: z.ZodType): Record<string, z.ZodType> {
  const { shape, def } = schema as unknown as ObjectSchema;
  if (def?.type !== 'object' || shape === undefined) throw new Error(`${eventType}: an event contract must be a z.strictObject, the audit gate reads its shape`);
  return shape;
}

const audited = Object.entries(registries).flatMap(([eventType, schema]) =>
  Object.entries(shapeOf(eventType, schema))
    .filter(([key]) => isAuditedKey(key, eventType))
    .map(([key, field]) => [eventType, key, field] as const),
);

describe('every event contract is a strict object (the shape the audit gate below reads)', () => {
  it.each(Object.entries(registries))('%s', (eventType, schema) => {
    expect(() => shapeOf(eventType, schema)).not.toThrow();
    // Strict: a key the contract does not declare is refused, so a stray `email` can never ride along in a payload.
    expect((schema as unknown as ObjectSchema).def?.catchall?.def?.type).toBe('never');
  });
});

describe('audited payload keys are bounded by every event contract that declares them (ADR-0021, golden rule 7)', () => {
  it('finds the audited keys of the event contracts (guards against a broken traversal)', () => {
    expect(audited.length).toBeGreaterThan(20);
    expect(audited.map(([, key]) => key)).toEqual(expect.arrayContaining(['agentId', 'role', 'level', 'from', 'to', 'prefix', 'provider', 'statusCategory', 'count', 'statusId', 'topicId', 'workflowId', 'contactId', 'companyId', 'domain', 'ticketId', 'ownerTeamId', 'messageId', 'priority', 'source', 'visibility', 'reason', 'fromStatusId', 'toStatusId', 'previousStatusId', 'enabled', 'client', 'kid', 'fieldType', 'fill', 'trust', 'connectionId', 'workspaceId', 'linkId', 'linearTeamId', 'linearProjectId', 'commentMode', 'publicMessages', 'internalNotes']));
  });

  it.each(audited.map(([eventType, key, field]) => [`${eventType}.${key}`, field] as const))('%s refuses free text', (_, field) => {
    expect(field.safeParse(FREE_TEXT).success).toBe(false);
  });
});
