import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { Message } from '../message.js';
import { InvalidMessageDataError } from '../ticketing.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const JANE = '00000000-0000-7000-8000-0000000000c9';
const FILE_1 = '00000000-0000-7000-8000-0000000000f1';
const FILE_2 = '00000000-0000-7000-8000-0000000000f2';

const clock = new FakeClock(new Date('2026-10-11T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const asAda = (): DomainContext => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [], teamIds: [] } });
const note = (body: string, attachmentIds?: readonly string[]) =>
  Message.internalNote({ ticketId: TICKET, productId: PRODUCT, agentId: ADA, body, ...(attachmentIds === undefined ? {} : { attachmentIds }) }, asAda());
const reply = (body: string, attachmentIds?: readonly string[]) =>
  Message.scheduleReply(
    { ticketId: TICKET, productId: PRODUCT, agentId: ADA, body, signature: null, senderName: 'Ada · Acme', sendAt: clock.now(), ...(attachmentIds === undefined ? {} : { attachmentIds }) },
    asAda(),
  );

describe('a message with attachments (ADR-0049 §7, modifies ADR-0034 §4)', () => {
  it('keeps the ids of its files, in the order they were given', () => {
    expect(expectOk(note('See the screenshots', [FILE_2, FILE_1])).toSnapshot().attachmentIds).toEqual([FILE_2, FILE_1]);
    expect(expectOk(reply('Here is your invoice', [FILE_1])).toSnapshot().attachmentIds).toEqual([FILE_1]);
  });

  it('may have an empty body when it carries at least one file: a note or a reply that only sends a file', () => {
    expect(expectOk(note('', [FILE_1])).toSnapshot()).toMatchObject({ body: '', attachmentIds: [FILE_1] });
    expect(expectOk(reply('  \n', [FILE_1])).toSnapshot().attachmentIds).toEqual([FILE_1]);
  });

  it('is still refused without text and without files', () => {
    expect(expectErr(note(''), InvalidMessageDataError).field).toBe('body');
    expect(expectErr(reply('   ', []), InvalidMessageDataError).field).toBe('body');
  });

  it('refuses an id that is not one, or the same file twice', () => {
    expect(expectErr(note('x', ['not-an-id']), InvalidMessageDataError).field).toBe('attachmentIds');
    expect(expectErr(note('x', [FILE_1, FILE_1]), InvalidMessageDataError).field).toBe('attachmentIds');
  });

  it('keeps the other rules of the body: a NUL is refused even next to a file', () => {
    expect(expectErr(note('a\u0000b', [FILE_1]), InvalidMessageDataError).field).toBe('body');
  });

  it('leaves the messages without files as they were', () => {
    const customer = expectOk(Message.customerMessage({ ticketId: TICKET, productId: PRODUCT, contactId: JANE, body: 'Hello' }, asAda()));
    expect(customer.toSnapshot().attachmentIds).toEqual([]);
    expect(Message.fromSnapshot({ ...customer.toSnapshot(), attachmentIds: undefined as unknown as string[] }).toSnapshot().attachmentIds).toEqual([]);
  });
});
