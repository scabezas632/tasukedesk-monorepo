import { describe, expect, it } from 'vitest';
import { replySendOf, reportForReply, verdictOf } from '../delivery-report.js';
import type { DsnRecipient } from '../ports/delivery-report.parser.js';

const block = (fields: Partial<DsnRecipient>): DsnRecipient => ({ finalRecipient: 'jane@example.org', originalRecipient: null, action: null, status: null, ...fields });

describe('verdictOf (ADR-0061 §1, §6: what one recipient block of a DSN says)', () => {
  it.each([
    ['failed 5.1.1', { action: 'failed', status: '5.1.1' }, { outcome: 'BOUNCED', bounceCode: 'UNKNOWN_RECIPIENT' }],
    ['failed 5.1.10', { action: 'failed', status: '5.1.10' }, { outcome: 'BOUNCED', bounceCode: 'UNKNOWN_RECIPIENT' }],
    ['failed 5.2.2', { action: 'failed', status: '5.2.2' }, { outcome: 'BOUNCED', bounceCode: 'MAILBOX_FULL' }],
    ['failed 5.2.1', { action: 'Failed', status: '5.2.1' }, { outcome: 'BOUNCED', bounceCode: 'MAILBOX_UNAVAILABLE' }],
    ['failed 5.7.1', { action: 'failed', status: '5.7.1' }, { outcome: 'BOUNCED', bounceCode: 'REJECTED' }],
    ['failed 5.4.4', { action: 'failed', status: '5.4.4' }, { outcome: 'BOUNCED', bounceCode: 'OTHER' }],
    ['failed without a status', { action: 'failed' }, { outcome: 'BOUNCED', bounceCode: 'OTHER' }],
    ['failed with a class 4 status', { action: 'failed', status: '4.4.1' }, { outcome: 'BOUNCED', bounceCode: 'OTHER' }],
    ['a class 5 status without an action', { status: '5.1.1' }, { outcome: 'BOUNCED', bounceCode: 'UNKNOWN_RECIPIENT' }],
    ['delayed 4.4.1', { action: 'delayed', status: '4.4.1' }, { outcome: 'DELAYED' }],
    ['a class 4 status without an action', { status: '4.2.2' }, { outcome: 'DELAYED' }],
  ] as const)('%s → %j', (_, fields, expected) => {
    expect(verdictOf(block(fields))).toEqual(expected);
  });

  it.each(['delivered', 'relayed', 'expanded'])('%s has no effect', (action) => {
    expect(verdictOf(block({ action, status: '2.0.0' }))).toBeUndefined();
  });

  it('has no effect without an action or a status', () => {
    expect(verdictOf(block({}))).toBeUndefined();
  });
});

describe('reportForReply (ADR-0061 §1, D8: only the block of the reply To counts)', () => {
  const to = ['Jane@Example.org'];

  it('takes the block of the To, comparing addresses without case', () => {
    const recipients = [block({ finalRecipient: 'cy@example.org', action: 'delayed' }), block({ finalRecipient: 'JANE@example.ORG', action: 'failed', status: '5.2.2' })];
    expect(reportForReply(recipients, to)).toEqual({ verdict: { outcome: 'BOUNCED', bounceCode: 'MAILBOX_FULL' }, recipientMatchesTo: true });
  });

  it('matches the To by the original recipient when the final one was rewritten', () => {
    const recipients = [block({ finalRecipient: 'jane@mail.example.org', originalRecipient: 'jane@example.org', action: 'failed', status: '5.1.1' })];
    expect(reportForReply(recipients, to)?.recipientMatchesTo).toBe(true);
  });

  it('says a bounce of a copy only is not of the To', () => {
    const recipients = [block({ finalRecipient: 'jane@example.org', action: 'delivered' }), block({ finalRecipient: 'cy@example.org', action: 'failed', status: '5.1.1' })];
    expect(reportForReply(recipients, to)).toEqual({ verdict: { outcome: 'BOUNCED', bounceCode: 'UNKNOWN_RECIPIENT' }, recipientMatchesTo: false });
  });

  it('has nothing to say when no block has an effect', () => {
    expect(reportForReply([block({ action: 'delivered' })], to)).toBeUndefined();
    expect(reportForReply([], to)).toBeUndefined();
  });
});

describe('replySendOf (ADR-0061 §2-3: our Message-ID of one send of a reply)', () => {
  const domains = ['ibu.example.com'];
  const id = '01928c4e-7b3a-7c2d-9e4f-0123456789ab';
  const hex = id.replaceAll('-', '');

  it('reads the reply and send 1 from a first send', () => {
    expect(replySendOf(`IBU-1042.${hex}@ibu.example.com`, domains)).toEqual({ deliveryId: id, sendNumber: 1 });
  });

  it('reads the send number of a resend, in any letter case', () => {
    expect(replySendOf(`ibu-7.${hex.toUpperCase()}-3@IBU.example.com`, domains)).toEqual({ deliveryId: id, sendNumber: 3 });
  });

  it.each([
    ['another domain', `IBU-1.${hex}@evil.example.org`],
    ['a notice without a ticket', `notice.${hex}@ibu.example.com`],
    ['a short id', 'IBU-1.abc@ibu.example.com'],
    ['a foreign id', 'CAF=abc@mail.gmail.com'],
    ['a zero send', `IBU-1.${hex}-0@ibu.example.com`],
  ])('never reads %s', (_, messageId) => {
    expect(replySendOf(messageId, domains)).toBeUndefined();
  });
});
