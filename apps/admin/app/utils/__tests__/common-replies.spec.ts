import { describe, expect, it } from 'vitest';
import type { CommonReply, CommonReplyTicket } from '@tasuke/sdk';
import { canUndoCommonReply, commonReplyErrorKey, defaultSelection, escalationRecipientsOf, isSelectable, isSettled, linkedRecipientsOf, outcomeOf, recipientsOf, skipReasonKey } from '../common-replies';

const has = (keys: string[]) => (key: string): boolean => keys.includes(key);
const origin = { id: 'tk1', number: 'IBU-1', subject: 'Caída', statusCategory: 'OPEN', discard: null } as const;
const related = (id: string, statusCategory: string, discard: unknown = null) => ({ id, number: `IBU-${id}`, subject: null, statusCategory, discard }) as never;

const outcome = (overrides: Partial<CommonReplyTicket> = {}): CommonReplyTicket => ({ ticketId: 'tk1', status: 'PENDING', messageId: null, code: null, deliveryStatus: null, ...overrides });
const record = (overrides: Partial<CommonReply> = {}): CommonReply => ({
  id: 'cr1',
  status: 'PREPARING',
  group: { kind: 'RELATED', ticketId: 'tk1' },
  authorId: 'a1',
  body: 'Ya está resuelto',
  bodyFormat: 'MARKDOWN',
  attachmentIds: [],
  requestedAt: '2026-10-21T12:00:00.000Z',
  sendAt: null,
  tickets: [outcome()],
  ...overrides,
});
const NOW = Date.parse('2026-10-21T12:00:05.000Z');

describe('who receives a common reply (ADR-0076 §3)', () => {
  it('lists the origin ticket first, then its related tickets, each with whether it can receive the reply', () => {
    const recipients = recipientsOf(origin, [related('tk2', 'OPEN'), related('tk3', 'SOLVED'), related('tk4', 'CLOSED'), related('tk5', 'NEW', { reason: 'SPAM' })]);
    expect(recipients.map((recipient) => [recipient.id, recipient.origin, recipient.state])).toEqual([
      ['tk1', true, 'open'],
      ['tk2', false, 'open'],
      ['tk3', false, 'solved'],
      ['tk4', false, 'closed'],
      ['tk5', false, 'discarded'],
    ]);
  });

  it('checks every open ticket by default, leaves a solved one unchecked, and never offers a closed or discarded one', () => {
    const recipients = recipientsOf(origin, [related('tk2', 'WAITING_CUSTOMER'), related('tk3', 'SOLVED'), related('tk4', 'CLOSED')]);
    expect(defaultSelection(recipients)).toEqual(['tk1', 'tk2']);
  });

  // ADR-0191 §5: one of them would make the API refuse them all.
  it('never offers one whose data are frozen, and says so, in the three groups', () => {
    const frozen = { frozenAt: '2026-10-20T10:00:00.000Z', contentWithheld: true } as const;
    const inGroup = { id: 'tk2', number: 'IBU-2', subject: null, excerpt: '', priority: 'NORMAL', statusCategory: 'SOLVED', discard: null, ...frozen } as const;
    for (const rows of [recipientsOf(origin, [inGroup]).slice(1), escalationRecipientsOf({ ticketIds: ['tk2'], tickets: [inGroup] }), linkedRecipientsOf([inGroup as never])]) {
      expect(rows).toEqual([expect.objectContaining({ id: 'tk2', subject: null, state: 'frozen', contentWithheld: true })]);
      expect([defaultSelection(rows), rows.some(isSelectable)]).toEqual([[], false]);
    }
  });
});

describe('who receives a common reply to the tickets of an escalation (ADR-0076 §3)', () => {
  it('takes the linked tickets in their order, the first as the origin, leaves out one the escalation does not name, and offers every ticket of an older API', () => {
    const recipients = escalationRecipientsOf({
      ticketIds: ['tk1', 'gone', 'tk2'],
      tickets: [
        { id: 'tk2', number: 'IBU-2', subject: null, excerpt: 'No exporta', priority: 'NORMAL' },
        { id: 'tk1', number: 'IBU-1', subject: 'Caída', excerpt: 'x', priority: 'HIGH', statusCategory: 'SOLVED', discarded: false },
      ],
    });
    expect(recipients.map((recipient) => [recipient.id, recipient.origin, recipient.state, recipient.subject])).toEqual([
      ['tk1', true, 'solved', 'Caída'],
      ['tk2', false, 'open', 'No exporta'],
    ]);
    expect(escalationRecipientsOf({ ticketIds: [], tickets: [] })).toEqual([]);
  });

  it('labels as origin only the ticket the API uploads the files to (the first linked one), even when the escalation no longer names it', () => {
    const recipients = escalationRecipientsOf({
      ticketIds: ['gone', 'tk1', 'tk2'],
      tickets: [
        { id: 'tk1', number: 'IBU-1', subject: 'Caída', excerpt: 'x', priority: 'HIGH' },
        { id: 'tk2', number: 'IBU-2', subject: null, excerpt: 'No exporta', priority: 'NORMAL' },
      ],
    });
    expect(recipients.map((recipient) => [recipient.id, recipient.origin])).toEqual([
      ['tk1', false],
      ['tk2', false],
    ]);
  });
});

describe('who receives a common reply to the tickets of a bulletin (ADR-0173 §5)', () => {
  const linked = (id: string, statusCategory: string, subject: string | null = 'Ingreso') => ({ id, number: `IBU-${id}`, subject, excerpt: 'No me deja entrar', statusCategory }) as never;

  it('keeps the order they were read in, says what each is about, and labels none', () => {
    const rows = linkedRecipientsOf([linked('tk1', 'SOLVED'), linked('tk2', 'NEW', null), linked('tk3', 'CLOSED')]);
    expect(rows.map(({ id, subject, state, origin }) => [id, subject, state, origin])).toEqual([['tk1', 'Ingreso', 'solved', false], ['tk2', 'No me deja entrar', 'open', false], ['tk3', 'Ingreso', 'closed', false]]);
  });
});

describe('the progress of a common reply (ADR-0076 §5)', () => {
  it('is settled once it is no longer preparing and no ticket waits for its reply', () => {
    expect(isSettled(record())).toBe(false);
    expect(isSettled(record({ status: 'RELEASED', tickets: [outcome({ status: 'PREPARED', messageId: 'm1' })] }))).toBe(false);
    expect(isSettled(record({ status: 'RELEASED', tickets: [outcome({ status: 'SENT', messageId: 'm1' }), outcome({ ticketId: 'tk2', status: 'SKIPPED', code: 'MAILBOX_READ_ONLY' })] }))).toBe(true);
    expect(isSettled(record({ status: 'CANCELLED', tickets: [outcome({ status: 'PREPARED', messageId: 'm1' })] }))).toBe(false); // prepared until settled (owner decision)
    expect(isSettled(record({ status: 'CANCELLED', tickets: [outcome({ status: 'CANCELLED' })] }))).toBe(true);
    expect(isSettled(record({ status: 'FAILED', tickets: [outcome({ status: 'CANCELLED', messageId: 'm1' })] }))).toBe(true);
  });

  it('reads a released reply by its live delivery: settled once every reply left, failed or was cancelled', () => {
    const released = (deliveryStatus: CommonReplyTicket['deliveryStatus']) => record({ status: 'RELEASED', tickets: [outcome({ status: 'PREPARED', messageId: 'm1', deliveryStatus })] });
    expect(isSettled(released('SCHEDULED'))).toBe(false);
    expect(isSettled(released('SENDING'))).toBe(false);
    expect(isSettled(released('SENT'))).toBe(true);
    expect(isSettled(released('FAILED'))).toBe(true);
    expect(isSettled(released('CANCELLED'))).toBe(true);
  });

  it('offers the one undo while the replies are prepared and until the shared instant, never after', () => {
    expect(canUndoCommonReply(record(), NOW)).toBe(true);
    expect(canUndoCommonReply(record({ status: 'RELEASED', sendAt: '2026-10-21T12:00:10.000Z' }), NOW)).toBe(true);
    expect(canUndoCommonReply(record({ status: 'RELEASED', sendAt: '2026-10-21T12:00:05.000Z' }), NOW)).toBe(false);
    expect(canUndoCommonReply(record({ status: 'CANCELLED' }), NOW)).toBe(false);
    expect(canUndoCommonReply(record({ status: 'FAILED' }), NOW)).toBe(false);
  });

  it('tells each ticket where its reply is: being prepared, waiting for the shared instant, being sent, sent, left out, cancelled, failed or lost', () => {
    expect(outcomeOf(outcome())).toBe('PENDING');
    expect(outcomeOf(outcome({ status: 'PREPARED', messageId: 'm1', deliveryStatus: 'SCHEDULED' }))).toBe('PREPARED');
    expect(outcomeOf(outcome({ status: 'PREPARED', messageId: 'm1', deliveryStatus: 'SENDING' }))).toBe('SENDING');
    expect(outcomeOf(outcome({ status: 'SENT', messageId: 'm1', deliveryStatus: 'SENT' }))).toBe('SENT');
    // A released reply stays PREPARED in the record (the API settles only an undone or failed send): its delivery says where it is.
    expect(outcomeOf(outcome({ status: 'PREPARED', messageId: 'm1', deliveryStatus: 'SENT' }))).toBe('SENT');
    expect(outcomeOf(outcome({ status: 'PREPARED', messageId: 'm1', deliveryStatus: 'FAILED' }))).toBe('FAILED');
    expect(outcomeOf(outcome({ status: 'PREPARED', messageId: 'm1', deliveryStatus: 'CANCELLED' }))).toBe('CANCELLED');
    expect(outcomeOf(outcome({ status: 'PREPARED', messageId: 'm1', deliveryStatus: null }))).toBe('PREPARED');
    for (const status of ['SKIPPED', 'CANCELLED', 'FAILED', 'MISSING'] as const) expect(outcomeOf(outcome({ status }))).toBe(status);
  });

  it('says why a ticket was left out by its code, and a code it does not know in general words', () => {
    const known = has(['tickets.commonReply.skip.MAILBOX_READ_ONLY']);
    expect(skipReasonKey('MAILBOX_READ_ONLY', known)).toBe('tickets.commonReply.skip.MAILBOX_READ_ONLY');
    expect(skipReasonKey('SOMETHING_NEW', known)).toBe('tickets.commonReply.skip.unknown');
    expect(skipReasonKey(null, known)).toBe('tickets.commonReply.skip.unknown');
  });

  it('says why the API refused the tickets chosen by its reason, and anything else by its code', () => {
    const known = has(['tickets.commonReply.refused.CLOSED', 'errors.COMMON_REPLY_NOT_ALLOWED', 'errors.UNKNOWN']);
    expect(commonReplyErrorKey('COMMON_REPLY_TICKETS_REFUSED', 'CLOSED', known)).toBe('tickets.commonReply.refused.CLOSED');
    expect(commonReplyErrorKey('COMMON_REPLY_TICKETS_REFUSED', 'NEW_REASON', known)).toBe('errors.UNKNOWN');
    expect(commonReplyErrorKey('COMMON_REPLY_NOT_ALLOWED', undefined, known)).toBe('errors.COMMON_REPLY_NOT_ALLOWED');
  });

  // ADR-0087 §2: the text is markdown of the subset; a refused one says why by its reason, else by its code.
  it('says why the API refused the markdown of the text by its reason', () => {
    const known = has(['tickets.editor.reasons.IMAGE_IN_LINK', 'errors.INVALID_MESSAGE_MARKDOWN']);
    expect(commonReplyErrorKey('INVALID_MESSAGE_MARKDOWN', 'IMAGE_IN_LINK', known)).toBe('tickets.editor.reasons.IMAGE_IN_LINK');
    expect(commonReplyErrorKey('INVALID_MESSAGE_MARKDOWN', 'NEW_REASON', known)).toBe('errors.INVALID_MESSAGE_MARKDOWN');
  });
});
