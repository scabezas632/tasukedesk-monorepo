import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { DefaultDomainContextFactory } from '../../../kernel/domain-context.js';
import { eventOf } from '../../../kernel/event-factory.js';
import { EventSchemaRegistry, InvalidEventPayloadError, UnregisteredEventTypeError } from '../event-schema-registry.js';
import { OutboxMapper } from '../outbox.mapper.js';
import { fromBinary, toBinary } from '../uuid-binary.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { DomainEvent } from '../../../kernel/domain-event.js';

const ids = new FakeIdGenerator();
const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({
  actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' },
  correlationId: 'corr-1',
  causationId: 'cause-1',
});
const aggregate = { type: 'Sample', id: ids.next(), productId: ids.next() };

const registry = new EventSchemaRegistry();
registry.register('sample.renamed', z.strictObject({ from: z.string(), to: z.string() }));
const mapper = new OutboxMapper(registry);

describe('OutboxMapper', () => {
  const event = eventOf('sample.renamed', aggregate, { from: 'a', to: 'b' }, ctx);

  it('maps an event to a pending outbox document with BSON UUID ids', () => {
    const doc = mapper.toDocument(event, { aggregateVersion: 4 });
    expect(fromBinary(doc._id)).toBe(event.id);
    expect(fromBinary(doc.aggregateId)).toBe(aggregate.id);
    expect(fromBinary(doc.tenantId)).toBe(TEST_TENANT_ID);
    expect(doc.productId && fromBinary(doc.productId)).toBe(aggregate.productId);
    expect(doc).toMatchObject({
      type: 'sample.renamed',
      aggregateType: 'Sample',
      aggregateVersion: 4,
      schemaVersion: 1,
      payload: { from: 'a', to: 'b' },
      correlationId: 'corr-1',
      causationId: 'cause-1',
      actor: { type: 'SYSTEM', id: 'scheduler' },
      occurredAt: event.occurredAt,
      status: 'pending',
      attempts: 0,
      maxAttempts: 8,
      nextAttemptAt: event.occurredAt,
      claimedBy: null,
      leaseExpiresAt: null,
      publishedAt: null,
      lastError: null,
    });
  });

  it('stores a null product for an event of an aggregate without one', () => {
    const doc = mapper.toDocument({ ...event, productId: null }, { aggregateVersion: 1 });
    expect(doc.productId).toBeNull();
  });

  it('round-trips a document to the envelope consumers receive', () => {
    const envelope = mapper.toEnvelope(mapper.toDocument(event, { aggregateVersion: 4 }));
    expect(envelope).toEqual({
      id: event.id,
      type: 'sample.renamed',
      schemaVersion: 1,
      occurredAt: event.occurredAt,
      aggregateType: 'Sample',
      aggregateId: aggregate.id,
      aggregateVersion: 4,
      tenantId: TEST_TENANT_ID,
      productId: aggregate.productId,
      actor: { type: 'SYSTEM', id: 'scheduler' },
      correlationId: 'corr-1',
      causationId: 'cause-1',
      payload: { from: 'a', to: 'b' },
    });
  });

  it('hands consumers the number of the event in each ticket thread it was given at record time (D32), and none when it has none', () => {
    const [ticketA, ticketB] = [ids.next(), ids.next()];
    const doc = { ...mapper.toDocument(event, { aggregateVersion: 4 }), ticketSequence: [{ ticketId: toBinary(ticketA), number: 7 }, { ticketId: toBinary(ticketB), number: 1 }] };

    expect(mapper.toEnvelope(doc).ticketSequence).toEqual({ [ticketA]: 7, [ticketB]: 1 });
    expect(mapper.toEnvelope(mapper.toDocument(event, { aggregateVersion: 4 }))).not.toHaveProperty('ticketSequence');
  });

  it('refuses to build an envelope from a stored row whose type or payload no longer satisfies a contract', () => {
    const doc = mapper.toDocument(event, { aggregateVersion: 4 });
    expect(() => mapper.toEnvelope({ ...doc, type: 'sample.unknown' })).toThrow(UnregisteredEventTypeError);
    expect(() => mapper.toEnvelope({ ...doc, payload: { from: 1, to: 'b' } })).toThrow(InvalidEventPayloadError);
  });

  // ADR-0030: a row without its tenant could be handed to a consumer in no tenant, or in the wrong one.
  it('refuses an event without a tenant before anything reaches the database', () => {
    const withoutTenant = { ...event };
    Reflect.deleteProperty(withoutTenant, 'tenantId');
    expect(() => mapper.toDocument(withoutTenant, { aggregateVersion: 1 })).toThrow(/tenant/i);
    expect(() => mapper.toDocument({ ...event, tenantId: 'not-an-id' as DomainEvent['tenantId'] }, { aggregateVersion: 1 })).toThrow(/tenant/i);
  });

  it('refuses to build an envelope from a stored row without a tenant, so the dispatcher fails it as poison', () => {
    const withoutTenant = mapper.toDocument(event, { aggregateVersion: 4 });
    Reflect.deleteProperty(withoutTenant, 'tenantId');
    expect(() => mapper.toEnvelope(withoutTenant)).toThrow(/tenant/i);
  });

  it('refuses an event type nobody registered a payload contract for', () => {
    expect(() => mapper.toDocument({ ...event, type: 'sample.unknown' }, { aggregateVersion: 1 })).toThrow(UnregisteredEventTypeError);
  });

  it('refuses a payload that breaks its contract and never echoes the values', () => {
    const bad = { ...event, payload: { from: 'a', to: 'canary@example.test', extra: 'canary@example.test' } };
    let error: unknown;
    try {
      mapper.toDocument(bad, { aggregateVersion: 1 });
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(InvalidEventPayloadError);
    expect((error as Error).message).toContain('sample.renamed');
    expect((error as Error).message).not.toContain('canary');
  });

  it('keeps only what the contract declares', () => {
    const lenient = new EventSchemaRegistry();
    lenient.register('sample.renamed', z.object({ from: z.string(), to: z.string() }));
    const doc = new OutboxMapper(lenient).toDocument({ ...event, payload: { from: 'a', to: 'b', leaked: 'x' } }, { aggregateVersion: 1 });
    expect(doc.payload).toEqual({ from: 'a', to: 'b' });
  });
});
