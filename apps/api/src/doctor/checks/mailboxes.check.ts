import type { GmailOAuthSettings } from '../../email/infrastructure/gmail.config.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';
import type { MailboxCounts } from '../doctor-ports.js';

/**
 * The email channel (ADR-0048): the installation's Gmail OAuth client (its id and the redirect URI to authorize at Google, never its secret), the master key the
 * mailboxes' access is sealed with, and the mailboxes by status with the messages whose intake keeps failing. Counts only: never an address.
 */
export function checkMailboxes(
  gmail: GmailOAuthSettings | undefined,
  options: {
    readonly sealing: boolean;
    readonly counts: MailboxCounts | undefined;
    readonly unavailable?: 'SKIPPED_NO_DATABASE' | 'SKIPPED_INVALID_CONFIGURATION';
    /** The client was saved from the panel (ADR-0052 §5), not set by `GMAIL_OAUTH_*`. */
    readonly saved?: boolean;
  },
): DoctorFinding[] {
  const { counts } = options;
  const registered = counts === undefined ? 0 : counts.connected + counts.notConnected + counts.disconnected;
  if (gmail === undefined) {
    return registered > 0 ? [finding('mailboxes', DoctorStatus.WARN, 'GMAIL_CLIENT_MISSING', { mailboxes: registered })] : [finding('mailboxes', DoctorStatus.SKIP, 'GMAIL_NOT_CONFIGURED')];
  }
  const findings = [
    options.sealing
      ? finding('mailboxes', DoctorStatus.OK, options.saved === true ? 'GMAIL_CLIENT_SAVED' : 'GMAIL_CLIENT_CONFIGURED', { clientId: gmail.clientId, redirectUri: gmail.redirectUri })
      : finding('mailboxes', DoctorStatus.FAIL, 'GMAIL_SEALING_MISSING'),
  ];
  if (counts === undefined) return [...findings, finding('mailboxes', DoctorStatus.SKIP, options.unavailable ?? 'SKIPPED_NO_DATABASE')];
  findings.push(finding('mailboxes', DoctorStatus.OK, 'MAILBOXES_STATUS', { connected: counts.connected, notConnected: counts.notConnected, disconnected: counts.disconnected, readOnly: counts.readOnly }));
  if (counts.disconnected > 0) findings.push(finding('mailboxes', DoctorStatus.WARN, 'MAILBOXES_DISCONNECTED', { disconnected: counts.disconnected }));
  if (counts.failingMessages > 0) findings.push(finding('mailboxes', DoctorStatus.WARN, 'MAILBOX_MESSAGES_FAILING', { messages: counts.failingMessages }));
  return findings;
}
