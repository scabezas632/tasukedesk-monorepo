import { counter, gauge, histogram } from '../../shared/application/metrics.js';
import { MAILBOX_STATUSES } from '../domain/support-mailbox.js';
import type { IgnoreReason } from './inbound-rules.js';

/** Every reason, checked by the compiler: a new reason without its label fails the build. */
const IGNORE_REASON_SET: Readonly<Record<IgnoreReason, true>> = {
  AUTO_SUBMITTED: true,
  PRECEDENCE_BULK: true,
  DELIVERY_STATUS: true,
  SPAM_VERDICT: true,
  OWN_MAILBOX: true,
  NO_SENDER: true,
  UNREADABLE: true,
};

/**
 * What became of a message the poller read: ACCEPTED (ticketing stored it), IGNORED (ADR-0024: not stored), QUARANTINED (`Tasuke/Error`), DEFERRED (an outage
 * or a conflict: the whole poll waits) or FAILED (it failed on its own and is read again, up to its quarantine).
 */
export const EMAIL_INBOUND_OUTCOMES = ['ACCEPTED', 'IGNORED', 'QUARANTINED', 'DEFERRED', 'FAILED'] as const;
export type EmailInboundOutcome = (typeof EMAIL_INBOUND_OUTCOMES)[number];

export const EMAIL_INBOUND_MESSAGES = counter('tasuke_email_inbound_messages_total', 'Inbound e-mails the pollers handled, by outcome.', {
  outcome: { oneOf: EMAIL_INBOUND_OUTCOMES },
});
export const EMAIL_IGNORED_MESSAGES = counter('tasuke_email_ignored_messages_total', 'Inbound e-mails ignored and not stored (ADR-0024), by reason.', {
  reason: { oneOf: Object.keys(IGNORE_REASON_SET) },
});
/** NEXT: read and moved on; PAUSED: not connected, or the provider is unavailable; STOPPED: the mailbox is gone. */
export const MAILBOX_POLL_DURATION = histogram('tasuke_email_mailbox_poll_duration_seconds', 'Time one poll of a support mailbox took, by result.', {
  result: { oneOf: ['NEXT', 'PAUSED', 'STOPPED'] },
}, [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120]);
export const SUPPORT_MAILBOXES = gauge('tasuke_email_mailboxes', 'Support mailboxes of the installation, by connection status (DISCONNECTED: the grant was revoked).', {
  status: { oneOf: MAILBOX_STATUSES },
});
