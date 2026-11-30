import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Message } from '../message.js';
import { InvalidMessageDataError } from '../ticketing.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const CONNECTION = '00000000-0000-7000-8000-00000000c0c1';
const NOTE = '00000000-0000-7000-8000-0000000000f9';

const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'LINEAR', productId: PRODUCT, connectionId: CONNECTION }, correlationId: 'corr-1' });

/** ADR-0126 §2, §3: the note an integration leaves is internal, authored by its connection, with the id derived from what it explains, and announced. */
describe('an integration note', () => {
  it('is an internal plain note authored by the connection, under the id it was given, announced as a note', () => {
    const note = expectOk(Message.integrationNote({ ticketId: TICKET, productId: PRODUCT, connectionId: CONNECTION, body: 'Linear note', id: NOTE }, ctx()));

    expect(note.toSnapshot()).toMatchObject({ id: NOTE, visibility: 'INTERNAL', author: { type: 'INTEGRATION', id: CONNECTION }, body: 'Linear note', bodyFormat: 'PLAIN', attachmentIds: [] });
    expect(note.pullEvents().map((event) => [event.type, event.actor, event.payload])).toEqual([['ticketing.internal-note-added', { type: 'INTEGRATION', id: CONNECTION }, { ticketId: TICKET, productId: PRODUCT, messageId: NOTE, visibility: 'INTERNAL' }]]);
  });

  it.each([
    ['an id that is not a UUID', { id: 'note-1' }, 'messageId'],
    ['a product that is not a UUID', { productId: 'portal' }, 'productId'],
    ['a connection that is not a UUID', { connectionId: 'linear' }, 'authorId'],
  ])('refuses %s', (_, override, field) => {
    expect(expectErr(Message.integrationNote({ ticketId: TICKET, productId: PRODUCT, connectionId: CONNECTION, body: 'x', id: NOTE, ...override }, ctx()), InvalidMessageDataError).field).toBe(field);
  });
});
