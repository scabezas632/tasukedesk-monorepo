import { describe, expect, it } from 'vitest';
import { FakeContactTicketPresence } from '../../../../../test/fakes/fake-contact-ticket-presence.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import type { ContactKnownProducts } from '../../../application/ports/contact-known-products.js';
import { ContactKnownProductsHandler } from '../contact-known-products.handler.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const TICKET = '00000000-0000-7000-8000-0000000000d1';
const ID = '00000000-0000-7000-8000-0000000000e1';

class SpyKnownProducts implements ContactKnownProducts {
  readonly marked: Array<[string, string]> = [];
  markKnownIn(contactId: string, productId: string): Promise<void> {
    this.marked.push([contactId, productId]);
    return Promise.resolve();
  }
}

const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: ID, type, schemaVersion: 1, occurredAt: new Date(0), aggregateType: 'Ticket', aggregateId: TICKET, aggregateVersion: 1, tenantId: TEST_TENANT_ID,
  productId: (payload['productId'] as string | null | undefined) ?? null, actor: { type: 'SYSTEM', id: 'test' }, correlationId: ID, causationId: ID, payload,
});

const opened = (productId: string | null) => ({
  ticketId: TICKET, productId, ownerTeamId: productId === null ? null : ID, statusId: productId === null ? null : ID, workflowVersion: productId === null ? null : 1,
  priority: 'NORMAL', source: 'API', contactId: CONTACT, topicId: null, messageId: ID, originKind: null, originTicketId: null, originMessageId: null,
});

/** ADR-0057: a product knows a contact once it has a ticket of theirs; the directory reads that from the contact, so the ticket events keep it there. */
describe('ContactKnownProductsHandler', () => {
  const make = () => {
    const known = new SpyKnownProducts();
    const presence = new FakeContactTicketPresence();
    return { known, presence, handler: new ContactKnownProductsHandler(known, presence) };
  };

  it('listens to the opening of a ticket, to its import and to its classification out of triage, under a consumer name of its own', () => {
    const { handler } = make();
    expect(handler.eventTypes).toEqual(['ticketing.ticket-opened', 'ticketing.ticket-imported', 'ticketing.ticket-triaged']);
    expect(handler.consumer).toBe('contacts-known-products');
  });

  it('marks the contact of a ticket opened in a product as known in that product', async () => {
    const { known, handler } = make();
    await handler.handle(envelope('ticketing.ticket-opened', opened(PRODUCT)));
    expect(known.marked).toEqual([[CONTACT, PRODUCT]]);
  });

  it('marks nothing for a ticket opened in triage: it has no product yet', async () => {
    const { known, handler } = make();
    await handler.handle(envelope('ticketing.ticket-opened', opened(null)));
    expect(known.marked).toEqual([]);
  });

  // ADR-0078 §2: an imported ticket announces itself with its own event, and its requester becomes known in the product as with any ticket.
  it('marks the requester of an imported ticket as known in its product', async () => {
    const { known, handler } = make();
    const imported = {
      ticketId: TICKET, number: 'IBU-42', productId: PRODUCT, ownerTeamId: ID, statusId: ID, statusCategory: 'OPEN', workflowVersion: 1, contactId: CONTACT, assigneeId: null, importedFrom: 'ZENDESK', externalId: 'zendesk:12345',
    };
    await handler.handle(envelope('ticketing.ticket-imported', imported));
    await handler.handle(envelope('ticketing.ticket-imported', imported)); // a redelivery only marks it again, which the set addition (and the inbox) make harmless
    expect(known.marked).toEqual([[CONTACT, PRODUCT], [CONTACT, PRODUCT]]);
    await expect(handler.handle(envelope('ticketing.ticket-imported', { ...imported, externalId: 'jane@acme.example.com' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });

  it('marks the contact of a ticket classified into a product, asking ticketing whose ticket it is', async () => {
    const { known, presence, handler } = make();
    presence.addTicket(TICKET, CONTACT);
    await handler.handle(envelope('ticketing.ticket-triaged', { ticketId: TICKET, productId: PRODUCT, ownerTeamId: ID, statusId: ID, workflowVersion: 1 }));
    expect(known.marked).toEqual([[CONTACT, PRODUCT]]);
  });

  it('fails for good on a payload that breaks its contract or a classified ticket that does not exist, without echoing anything', async () => {
    const { known, handler } = make();
    await expect(handler.handle(envelope('ticketing.ticket-opened', { ticketId: 'x', contactId: 'jane@acme.example.com' }))).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(handler.handle(envelope('ticketing.ticket-triaged', { ticketId: TICKET, productId: PRODUCT, ownerTeamId: ID, statusId: ID, workflowVersion: 1 }))).rejects.toBeInstanceOf(PermanentHandlerError);
    expect(known.marked).toEqual([]);
  });
});
