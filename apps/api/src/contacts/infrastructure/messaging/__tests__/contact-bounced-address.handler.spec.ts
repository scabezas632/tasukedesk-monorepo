import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import type { Result } from '../../../../shared/kernel/result.js';
import { ContactAlreadyExistsError } from '../../../domain/contact.errors.js';
import type { FlagBouncedAddress, FlagBouncedAddressCommand } from '../../../application/flag-bounced-address.js';
import { ContactBouncedAddressHandler } from '../contact-bounced-address.handler.js';

const TICKET = '00000000-0000-7000-8000-0000000000d1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const ID = '00000000-0000-7000-8000-0000000000e1';
const OCCURRED = new Date('2026-10-13T09:00:00.000Z');

const envelope = (payload: Record<string, unknown>): EventEnvelope => ({
  id: ID, type: 'ticketing.reply-bounced', schemaVersion: 1, occurredAt: OCCURRED, aggregateType: 'Message', aggregateId: ID, aggregateVersion: 3, tenantId: TEST_TENANT_ID,
  productId: ID, actor: { type: 'SYSTEM', id: 'email-delivery-report' }, correlationId: 'corr', causationId: 'cause', payload,
});

/** ADR-0061 §8: contacts' reaction to a bounced reply is to flag the address; the handler only translates the event into a command of the system. */
describe('ContactBouncedAddressHandler', () => {
  type Outcome = Result<{ flagged: boolean }, ConcurrencyError | ContactAlreadyExistsError>;
  const make = (outcome: Outcome = Ok({ flagged: true })) => {
    const calls: FlagBouncedAddressCommand[] = [];
    const flag = { execute: (command: FlagBouncedAddressCommand) => { calls.push(command); return Promise.resolve(outcome); } } as unknown as FlagBouncedAddress;
    return { calls, handler: new ContactBouncedAddressHandler(flag) };
  };

  it('listens to bounced replies under a consumer name of its own', () => {
    const { handler } = make();
    expect(handler.eventTypes).toEqual(['ticketing.reply-bounced']);
    expect(handler.consumer).toBe('contacts-bounced-address');
  });

  it('flags the contact of the event with its code, dated when the bounce was recorded, as the system of the tenant', async () => {
    const { handler, calls } = make();
    await handler.handle(envelope({ ticketId: TICKET, productId: ID, messageId: ID, authorId: ID, contactId: CONTACT, reason: 'MAILBOX_FULL' }));
    expect(calls).toEqual([{ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'contacts-bounced-address' }, contactId: CONTACT, ticketId: TICKET, code: 'MAILBOX_FULL', bouncedAt: OCCURRED, correlationId: 'corr', causationId: ID }]);
  });

  it('fails for good on a payload that breaks its contract, without echoing it', async () => {
    const { handler } = make();
    const failure = handler.handle(envelope({ ticketId: TICKET, contactId: CONTACT, reason: 'MAILBOX_FULL', to: 'jane@acme.example.com' }));
    await expect(failure).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(failure).rejects.not.toThrow(/jane/);
  });

  const bounced = () => envelope({ ticketId: TICKET, productId: ID, messageId: ID, authorId: ID, contactId: CONTACT, reason: 'MAILBOX_FULL' });

  it('throws a conflict as it is, so that the dispatcher retries it (a lost race)', async () => {
    const conflict = new ConcurrencyError('Contact', CONTACT);
    const { handler } = make(Err(conflict));
    await expect(handler.handle(bounced())).rejects.toBe(conflict);
  });

  it('fails for good when the contact conflicts with another one, which no retry changes', async () => {
    const { handler } = make(Err(new ContactAlreadyExistsError('EMAIL')));
    const failure = handler.handle(bounced());
    await expect(failure).rejects.toBeInstanceOf(PermanentHandlerError);
    await expect(failure).rejects.toMatchObject({ code: 'CONTACT_ALREADY_EXISTS' });
  });
});
