import { counter, gauge, histogram } from '../../shared/application/metrics.js';
import { MAILBOX_STATUSES } from '../domain/support-mailbox.js';
import type { SignatureSource } from './ports/inbound-email-parser.js';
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
/**
 * What became of a delivery report (ADR-0061), always ignored afterwards as `DELIVERY_STATUS`: what ticketing did with it (`bounced`, `delayed`, `stale`,
 * `cc_only`, `already_failed`, `not_sent`), or why it never reached ticketing.
 */
export const DELIVERY_REPORT_OUTCOMES = ['bounced', 'delayed', 'no_effect', 'unauthenticated', 'unreadable', 'uncorrelated', 'unknown_to', 'stale', 'cc_only', 'already_failed', 'not_sent'] as const;
export type DeliveryReportOutcome = (typeof DELIVERY_REPORT_OUTCOMES)[number];
/** ADR-0061 §9: the sender of a report is `gmail` (`mailer-daemon@googlemail.com`) or `remote` (any other), never its address. */
export const DELIVERY_REPORT_SOURCES = ['gmail', 'remote'] as const;
export type DeliveryReportSource = (typeof DELIVERY_REPORT_SOURCES)[number];
export const EMAIL_DELIVERY_REPORTS = counter('tasuke_email_delivery_reports_total', 'Delivery reports (DSN) the pollers read (ADR-0061), by outcome and kind of sender.', {
  outcome: { oneOf: DELIVERY_REPORT_OUTCOMES },
  source: { oneOf: DELIVERY_REPORT_SOURCES },
});
/** NEXT: read and moved on; PAUSED: not connected, or the provider is unavailable; STOPPED: the mailbox is gone. */
export const MAILBOX_POLL_DURATION = histogram('tasuke_email_mailbox_poll_duration_seconds', 'Time one poll of a support mailbox took, by result.', {
  result: { oneOf: ['NEXT', 'PAUSED', 'STOPPED'] },
}, [0.1, 0.25, 0.5, 1, 2.5, 5, 10, 30, 60, 120]);
export const SUPPORT_MAILBOXES = gauge('tasuke_email_mailboxes', 'Support mailboxes of the installation, by connection status (DISCONNECTED: the grant was revoked).', {
  status: { oneOf: MAILBOX_STATUSES },
});

/** Every signal that finds a signature (ADR-0073 §2), checked by the compiler. */
const SIGNATURE_SOURCE_SET: Readonly<Record<SignatureSource, true>> = { html: true, delimiter: true, heuristic: true };
/** ADR-0073 §5: counted by the signal that found it, never with any of its text. */
export const EMAIL_SIGNATURES_DETECTED = counter('tasuke_email_signatures_detected_total', 'Customer signatures found in accepted inbound e-mails (ADR-0073), by the signal that found them.', {
  source: { oneOf: Object.keys(SIGNATURE_SOURCE_SET) },
});
/** What the cleaning of an inbound body removed (ADR-0073 §1): a repeated link, a repeated phone, a marker of a remote image in the signature. */
export const EMAIL_BODY_CLEANING_KINDS = ['link', 'phone', 'image'] as const;
export const EMAIL_BODY_CLEANED = counter('tasuke_email_body_cleaned_total', 'Repeated links and phones and remote-image markers removed from accepted inbound e-mails (ADR-0073), by kind.', {
  kind: { oneOf: EMAIL_BODY_CLEANING_KINDS },
});
