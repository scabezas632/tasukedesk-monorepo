import { describe, expect, it } from 'vitest';
import { isSystemAddress, systemNoticeRefusal } from '../system-notice.policy.js';
import type { SystemNoticeFacts } from '../system-notice.policy.js';

const acknowledgement: SystemNoticeFacts = {
  kind: 'ACKNOWLEDGEMENT',
  source: 'EMAIL',
  ticketState: 'PRODUCT',
  discardReason: null,
  acknowledgementEnabled: true,
  senderAuthenticated: true,
  recipient: 'jane@example.org',
  recipientIsMailbox: false,
  mailboxReadOnly: false,
};
const notSupport: SystemNoticeFacts = { ...acknowledgement, kind: 'NOT_SUPPORT', ticketState: 'DISCARDED', discardReason: 'NOT_SUPPORT', acknowledgementEnabled: false };

describe('when a system notice may leave (ADR-0050 §4, ADR-0035 §3-4)', () => {
  it.each<[string, SystemNoticeFacts, string | undefined]>([
    ['an acknowledgement of an e-mail ticket of a product that has it on, to an authenticated sender', acknowledgement, undefined],
    ['an acknowledgement when the product has it off', { ...acknowledgement, acknowledgementEnabled: false }, 'DISABLED'],
    ['an acknowledgement of a widget ticket', { ...acknowledgement, source: 'WEB' }, 'NOT_EMAIL'],
    ['an acknowledgement of an API ticket', { ...acknowledgement, source: 'API' }, 'NOT_EMAIL'],
    ['an acknowledgement of a ticket in triage', { ...acknowledgement, ticketState: 'PENDING_TRIAGE' }, 'IN_TRIAGE'],
    ['an acknowledgement of a ticket discarded meanwhile', { ...acknowledgement, ticketState: 'DISCARDED', discardReason: 'SPAM' }, 'TICKET_DISCARDED'],
    ['an acknowledgement to a sender without aligned SPF or DKIM', { ...acknowledgement, senderAuthenticated: false }, 'SENDER_NOT_AUTHENTICATED'],
    ['an acknowledgement to a noreply address', { ...acknowledgement, recipient: 'noreply@shop.example.com' }, 'SYSTEM_ADDRESS'],
    ['an acknowledgement to a mailbox of the installation', { ...acknowledgement, recipientIsMailbox: true }, 'OWN_MAILBOX'],
    ['an acknowledgement through a READ_ONLY mailbox', { ...acknowledgement, mailboxReadOnly: true }, 'MAILBOX_READ_ONLY'],
    ['a NOT_SUPPORT notice on a ticket discarded as NOT_SUPPORT', notSupport, undefined],
    ['a NOT_SUPPORT notice on a ticket discarded as SPAM', { ...notSupport, discardReason: 'SPAM' }, 'NOT_APPLICABLE'],
    ['a NOT_SUPPORT notice on a ticket discarded as AUTOMATED', { ...notSupport, discardReason: 'AUTOMATED' }, 'NOT_APPLICABLE'],
    ['a NOT_SUPPORT notice on a ticket restored since', { ...notSupport, ticketState: 'PRODUCT', discardReason: null }, 'NOT_APPLICABLE'],
    ['a NOT_SUPPORT notice to an unauthenticated sender', { ...notSupport, senderAuthenticated: false }, 'SENDER_NOT_AUTHENTICATED'],
    ['a NOT_SUPPORT notice to postmaster', { ...notSupport, recipient: 'postmaster@example.org' }, 'SYSTEM_ADDRESS'],
    ['a NOT_SUPPORT notice to a mailbox of the installation', { ...notSupport, recipientIsMailbox: true }, 'OWN_MAILBOX'],
    ['a NOT_SUPPORT notice through a READ_ONLY mailbox', { ...notSupport, mailboxReadOnly: true }, 'MAILBOX_READ_ONLY'],
  ])('%s → %s', (_, facts, expected) => {
    expect(systemNoticeRefusal(facts)).toBe(expected);
  });
});

describe('the addresses a system notice never answers (ADR-0050 §4.3)', () => {
  it.each([
    'noreply@example.org', 'no-reply@example.org', 'No_Reply@example.org', 'donotreply@example.org', 'do-not-reply@example.org',
    'mailer-daemon@example.org', 'MAILER-DAEMON@example.org', 'postmaster@example.org', 'bounce@example.org', 'bounces+abc@example.org', 'noreply-billing@example.org',
  ])('%s is a system address', (address) => {
    expect(isSystemAddress(address)).toBe(true);
  });

  it.each(['jane@example.org', 'noreplyjane@example.org', 'reply@example.org', 'postmasters-club@example.org', 'not-an-address'])('%s is a person', (address) => {
    expect(isSystemAddress(address)).toBe(address === 'not-an-address');
  });
});
