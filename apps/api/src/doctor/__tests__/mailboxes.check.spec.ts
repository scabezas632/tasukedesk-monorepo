import { describe, expect, it } from 'vitest';
import { checkMailboxes } from '../checks/mailboxes.check.js';
import type { MailboxCounts } from '../doctor-ports.js';

const client = { clientId: 'example.apps.googleusercontent.com', clientSecret: 'gmail-client-secret-value', redirectUri: 'https://desk.example.com/mailboxes/callback' };
const counts = (overrides: Partial<MailboxCounts> = {}): MailboxCounts => ({ connected: 0, notConnected: 0, disconnected: 0, readOnly: 0, failingMessages: 0, ...overrides });

describe('the mailboxes check', () => {
  it('prints the Gmail client and the redirect URI to register at Google, never the secret, then the mailboxes by status', () => {
    const findings = checkMailboxes(client, { sealing: true, counts: counts({ connected: 2, notConnected: 1, readOnly: 1 }) });

    expect(findings).toEqual([
      { check: 'mailboxes', status: 'ok', code: 'GMAIL_CLIENT_CONFIGURED', facts: { clientId: 'example.apps.googleusercontent.com', redirectUri: 'https://desk.example.com/mailboxes/callback' } },
      { check: 'mailboxes', status: 'ok', code: 'MAILBOXES_STATUS', facts: { connected: 2, notConnected: 1, disconnected: 0, readOnly: 1 } },
    ]);
    expect(JSON.stringify(findings)).not.toContain('gmail-client-secret-value');
  });

  it('fails a Gmail client without the master key that seals the mailboxes access', () => {
    expect(checkMailboxes(client, { sealing: false, counts: counts() })[0]).toEqual({ check: 'mailboxes', status: 'fail', code: 'GMAIL_SEALING_MISSING' });
  });

  it('warns about disconnected mailboxes and messages that keep failing their intake', () => {
    const findings = checkMailboxes(client, { sealing: true, counts: counts({ connected: 1, disconnected: 1, failingMessages: 3 }) });

    expect(findings.slice(2)).toEqual([
      { check: 'mailboxes', status: 'warn', code: 'MAILBOXES_DISCONNECTED', facts: { disconnected: 1 } },
      { check: 'mailboxes', status: 'warn', code: 'MAILBOX_MESSAGES_FAILING', facts: { messages: 3 } },
    ]);
  });

  it('skips the mailboxes without a Gmail client when there are none, and warns when some wait for one', () => {
    expect(checkMailboxes(undefined, { sealing: true, counts: counts() })).toEqual([{ check: 'mailboxes', status: 'skip', code: 'GMAIL_NOT_CONFIGURED' }]);
    expect(checkMailboxes(undefined, { sealing: true, counts: counts({ notConnected: 2 }) })).toEqual([{ check: 'mailboxes', status: 'warn', code: 'GMAIL_CLIENT_MISSING', facts: { mailboxes: 2 } }]);
  });

  it('still reports the client when the mailboxes cannot be read', () => {
    expect(checkMailboxes(client, { sealing: true, counts: undefined, unavailable: 'SKIPPED_NO_DATABASE' }).map((item) => `${item.status} ${item.code}`)).toEqual([
      'ok GMAIL_CLIENT_CONFIGURED',
      'skip SKIPPED_NO_DATABASE',
    ]);
  });
});
