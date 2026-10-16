import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { DeliveryReportSkipReason } from '../../ticketing/application/record-reply-delivery-report.js';
import { domainOfAddress } from '../domain/email-address.js';
import { replySendOf, reportForReply, verdictOf } from './delivery-report.js';
import type { DeliveryReportOutcome } from './email-intake.metrics.js';
import { senderAuthenticated } from './inbound-rules.js';
import type { DeliveryReport, DeliveryReportParser } from './ports/delivery-report.parser.js';
import type { InboundEmailParser, ParsedEmail } from './ports/inbound-email-parser.js';
import type { Mailbox, MailboxAccess, MailboxFailure } from './ports/mailbox.js';
import type { ReplyDeliveryReports, ReplySend, SentReplyLookup } from './ports/reply-delivery-reports.js';
import type { InboundContext } from './process-inbound-email.js';

export interface DeliveryReportDeps {
  readonly parser: DeliveryReportParser;
  readonly replies: ReplyDeliveryReports;
  readonly sends: SentReplyLookup;
}

/** What reading a report came to: an outcome to count (the report is then ignored), a refusal of ticketing, or a failure of the mailbox to read again. */
export type DeliveryReportDecision =
  | { readonly kind: 'READ'; readonly outcome: DeliveryReportOutcome }
  | { readonly kind: 'REFUSED'; readonly code: string }
  | { readonly kind: 'MAILBOX'; readonly failure: MailboxFailure };

const SKIPPED: Readonly<Record<DeliveryReportSkipReason, DeliveryReportOutcome>> = {
  UNKNOWN_REPLY: 'uncorrelated',
  NOT_AN_EMAIL_REPLY: 'uncorrelated',
  NOT_PRIMARY_RECIPIENT: 'cc_only',
  STALE_SEND: 'stale',
  ALREADY_FAILED: 'already_failed',
  NOT_SENT: 'not_sent',
};

const read = (outcome: DeliveryReportOutcome): DeliveryReportDecision => ({ kind: 'READ', outcome });

/**
 * ADR-0061 §1-2: a delivery report is read only when its sender is authenticated, correlated with one send of one reply by the original `Message-ID` (our
 * shape at a mailbox domain, else the one Gmail kept), or by an `In-Reply-To` of our exact shape when the report carries no original (never `References`),
 * and handed to ticketing as the SYSTEM with the verdict of the reply's `To`. The `To` is the original's, else the sent copy's. The addresses stay in memory.
 */
export class ReadDeliveryReport {
  constructor(private readonly deps: DeliveryReportDeps & { readonly mailbox: Mailbox; readonly emails: InboundEmailParser }) {}

  async read(context: InboundContext, raw: Uint8Array, parsed: ParsedEmail, sender: string | null): Promise<DeliveryReportDecision> {
    if (sender === null || !senderAuthenticated(parsed.authenticationResults, sender)) return read('unauthenticated');
    let report: DeliveryReport;
    try {
      report = await this.deps.parser.parse(raw);
    } catch {
      return read('unreadable');
    }
    if (!report.recipients.some((block) => verdictOf(block) !== undefined)) return read('no_effect');
    const send = await this.sendOf(report, parsed.inReplyTo[0], [...new Set(context.routes.flatMap((route) => route.addresses).map(domainOfAddress))]);
    if (send === undefined) return read('uncorrelated');
    const to = report.original !== null && report.original.to.length > 0 ? Ok(report.original.to) : await this.sentTo(context.access, send);
    if (to.isErr()) return { kind: 'MAILBOX', failure: to.unwrapErr() };
    if (to.unwrap().length === 0) return read('unknown_to');
    const found = reportForReply(report.recipients, to.unwrap());
    if (found === undefined) return read('no_effect');
    const answer = await this.deps.replies.record({
      actor: { type: 'SYSTEM', tenantId: context.tenantId, reason: 'email-delivery-report' },
      messageId: send.deliveryId,
      sendNumber: send.sendNumber,
      recipientMatchesTo: found.recipientMatchesTo,
      ...found.verdict,
    });
    if (answer.kind === 'REFUSED') return answer;
    const outcome = answer.outcome;
    return read(outcome.kind === 'SKIPPED' ? SKIPPED[outcome.reason] : outcome.kind === 'BOUNCED' ? 'bounced' : 'delayed');
  }

  private async sendOf(report: DeliveryReport, inReplyTo: string | undefined, domains: readonly string[]): Promise<ReplySend | undefined> {
    const original = report.original?.messageId ?? null;
    if (original === null) return inReplyTo === undefined ? undefined : replySendOf(inReplyTo, domains);
    const ours = replySendOf(original, domains);
    if (ours !== undefined) return ours;
    const kept = await this.deps.sends.sendOf(original);
    return kept.isSome() ? kept.unwrap() : undefined;
  }

  /** The `To` of the copy the mailbox sent (ADR-0061 §2.3: a report without its original); none when the send left no record or the copy is gone. */
  private async sentTo(access: MailboxAccess, send: ReplySend): Promise<Result<readonly string[], MailboxFailure>> {
    const sent = await this.deps.sends.find(send.deliveryId, send.sendNumber);
    if (sent.isNone()) return Ok([]);
    const fetched = await this.deps.mailbox.fetch(access, sent.unwrap().providerMessageId);
    if (fetched.isErr()) return fetched.unwrapErr().kind === 'NOT_FOUND' ? Ok([]) : Err(fetched.unwrapErr());
    const copy = await this.deps.emails.parse(fetched.unwrap().raw);
    return Ok(copy.to.map((address) => address.address));
  }
}
