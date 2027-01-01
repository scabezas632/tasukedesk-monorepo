import { describe, expect, it } from 'vitest';
import { ERASED_PERSON } from '../../../shared/kernel/erased-person.js';
import { isSystemAddress, systemNoticeRefusal } from '../system-notice.policy.js';
import type { SystemNoticeFacts } from '../system-notice.policy.js';

const acknowledgement: SystemNoticeFacts = {
  kind: 'ACKNOWLEDGEMENT',
  source: 'EMAIL',
  ticketState: 'PRODUCT',
  discardReason: null,
  acknowledgementEnabled: true,
  escalationNoticeEnabled: false,
  satisfactionSurveyEnabled: false,
  automationNoticeEnabled: false,
  automationOnEscalation: false,
  statusCategory: 'NEW',
  escalationWindowOpen: false,
  notifiedRecently: false,
  senderAuthenticated: true,
  recipient: 'jane@example.org',
  recipientIsMailbox: false,
  mailboxReadOnly: false,
  frozen: false,
};
const notSupport: SystemNoticeFacts = { ...acknowledgement, kind: 'NOT_SUPPORT', ticketState: 'DISCARDED', discardReason: 'NOT_SUPPORT', acknowledgementEnabled: false };
const escalation: SystemNoticeFacts = { ...acknowledgement, kind: 'ESCALATION_NOTICE', acknowledgementEnabled: false, escalationNoticeEnabled: true, statusCategory: 'ON_HOLD', escalationWindowOpen: true };
const automation: SystemNoticeFacts = { ...acknowledgement, kind: 'AUTOMATION_NOTICE', acknowledgementEnabled: false, automationNoticeEnabled: true, statusCategory: 'SOLVED' };
const onEscalation: SystemNoticeFacts = { ...automation, automationOnEscalation: true, statusCategory: 'ON_HOLD', escalationWindowOpen: true };

describe('when a system notice may leave (ADR-0050 §4, ADR-0035 §3-4, ADR-0053 §4)', () => {
  it('none leaves for a ticket whose data are frozen, and that is what its record says (ADR-0191 §5)', () => {
    const survey: SystemNoticeFacts = { ...acknowledgement, kind: 'SATISFACTION_SURVEY', satisfactionSurveyEnabled: true, statusCategory: 'SOLVED' };
    for (const facts of [acknowledgement, notSupport, escalation, automation, onEscalation, survey]) {
      expect(systemNoticeRefusal(facts)).toBeUndefined();
      expect(systemNoticeRefusal({ ...facts, frozen: true })).toBe('DATA_FROZEN');
    }
    expect(systemNoticeRefusal({ ...acknowledgement, source: 'WEB', frozen: true })).toBe('DATA_FROZEN');
  });

  it.each<[string, SystemNoticeFacts, string | undefined]>([
    ['an acknowledgement of an e-mail ticket of a product that has it on, to an authenticated sender', acknowledgement, undefined],
    ['an acknowledgement when the product has it off', { ...acknowledgement, acknowledgementEnabled: false }, 'DISABLED'],
    ['an acknowledgement of a widget ticket', { ...acknowledgement, source: 'WEB' }, 'NOT_EMAIL'],
    ['a rule\'s notice on «escalation created» while the window is open (ADR-0085 §9)', onEscalation, undefined],
    ['a rule\'s notice on «escalation created», the old escalation notice being off', { ...onEscalation, escalationNoticeEnabled: false }, undefined],
    ['a rule\'s notice on «escalation created» for a solved ticket', { ...onEscalation, statusCategory: 'SOLVED' }, 'TICKET_RESOLVED'],
    ['a rule\'s notice on «escalation created» for a closed ticket', { ...onEscalation, statusCategory: 'CLOSED' }, 'TICKET_RESOLVED'],
    ['a rule\'s notice on «escalation created» once every escalation closed', { ...onEscalation, escalationWindowOpen: false }, 'WINDOW_CLOSED'],
    ['a rule\'s notice on «escalation created» within 24 hours of another', { ...onEscalation, notifiedRecently: true }, 'NOTIFIED_RECENTLY'],
    ['a rule\'s notice on «escalation created» of a rule turned off', { ...onEscalation, automationNoticeEnabled: false }, 'DISABLED'],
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
    ['an escalation notice of an e-mail ticket whose window is still open, of a product that has it on', escalation, undefined],
    ['an escalation notice, whatever the acknowledgement says', { ...escalation, acknowledgementEnabled: true, escalationNoticeEnabled: false }, 'DISABLED'],
    ['an escalation notice of a widget ticket', { ...escalation, source: 'WEB' }, 'NOT_EMAIL'],
    ['an escalation notice of an API ticket', { ...escalation, source: 'API' }, 'NOT_EMAIL'],
    ['an escalation notice of a ticket discarded meanwhile', { ...escalation, ticketState: 'DISCARDED', discardReason: 'SPAM' }, 'TICKET_DISCARDED'],
    ['an escalation notice of a ticket in triage', { ...escalation, ticketState: 'PENDING_TRIAGE', statusCategory: null }, 'IN_TRIAGE'],
    ['an escalation notice of a SOLVED ticket', { ...escalation, statusCategory: 'SOLVED' }, 'TICKET_RESOLVED'],
    ['an escalation notice of a CLOSED ticket', { ...escalation, statusCategory: 'CLOSED' }, 'TICKET_RESOLVED'],
    ['an escalation notice whose window closed during the grace wait', { ...escalation, escalationWindowOpen: false }, 'WINDOW_CLOSED'],
    ['an escalation notice when the ticket had one in the last 24 hours', { ...escalation, notifiedRecently: true }, 'NOTIFIED_RECENTLY'],
    ['an escalation notice to an unauthenticated sender', { ...escalation, senderAuthenticated: false }, 'SENDER_NOT_AUTHENTICATED'],
    ['an escalation notice to a noreply address', { ...escalation, recipient: 'noreply@shop.example.com' }, 'SYSTEM_ADDRESS'],
    ['an escalation notice to a mailbox of the installation', { ...escalation, recipientIsMailbox: true }, 'OWN_MAILBOX'],
    ['an escalation notice through a READ_ONLY mailbox', { ...escalation, mailboxReadOnly: true }, 'MAILBOX_READ_ONLY'],
    ['a rule\'s notice of an e-mail ticket, whatever its status, while the rule still sends it', automation, undefined],
    ['a rule\'s notice once the rule was turned off or lost its notice', { ...automation, automationNoticeEnabled: false }, 'DISABLED'],
    ['a rule\'s notice of a widget ticket', { ...automation, source: 'WEB' }, 'NOT_EMAIL'],
    ['a rule\'s notice of a ticket discarded meanwhile', { ...automation, ticketState: 'DISCARDED', discardReason: 'SPAM' }, 'TICKET_DISCARDED'],
    ['a rule\'s notice to an unauthenticated sender', { ...automation, senderAuthenticated: false }, 'SENDER_NOT_AUTHENTICATED'],
    ['a rule\'s notice to a noreply address', { ...automation, recipient: 'noreply@shop.example.com' }, 'SYSTEM_ADDRESS'],
    ['a rule\'s notice through a READ_ONLY mailbox', { ...automation, mailboxReadOnly: true }, 'MAILBOX_READ_ONLY'],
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

  it('never writes to the person whose data was erased (ADR-0191 §4)', () => {
    expect(isSystemAddress(ERASED_PERSON.email)).toBe(true);
  });

  it.each(['jane@example.org', 'noreplyjane@example.org', 'reply@example.org', 'postmasters-club@example.org', 'not-an-address'])('%s is a person', (address) => {
    expect(isSystemAddress(address)).toBe(address === 'not-an-address');
  });
});
