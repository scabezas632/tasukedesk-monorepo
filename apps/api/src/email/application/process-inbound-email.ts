import type { AppLogger } from '../../shared/application/app-logger.js';
import { NOOP_METRICS } from '../../shared/application/metrics.js';
import type { Metrics } from '../../shared/application/metrics.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { domainOfAddress, withoutPlusTag } from '../domain/email-address.js';
import { cleanEmailSubject, ignoreReasonOf, numbersInReferences, plusNumbersOf, routeOf, senderAuthenticated, TRUNCATION_MARK, truncatedBody } from './inbound-rules.js';
import type { IgnoreReason, MailboxRoute } from './inbound-rules.js';
import type { IntakeFailureStore, IntakeFaults } from './ports/intake-failure.store.js';
import type { MailboxAddressDirectory } from './ports/mailbox-address.directory.js';
import type { InboundEmailParser, ParsedEmail } from './ports/inbound-email-parser.js';
import type { FetchedMail, Mailbox, MailboxAccess, MailboxFailure } from './ports/mailbox.js';
import type { ReceiveEmailCommand, TicketIntake } from './ports/ticket-intake.js';
import { EMAIL_BODY_CLEANED, EMAIL_DELIVERY_REPORTS, EMAIL_IGNORED_MESSAGES, EMAIL_INBOUND_MESSAGES, EMAIL_SIGNATURES_DETECTED } from './email-intake.metrics.js';
import type { DeliveryReportOutcome } from './email-intake.metrics.js';
import { ReadDeliveryReport } from './read-delivery-report.js';
import type { DeliveryReportDecision, DeliveryReportDeps } from './read-delivery-report.js';

/** The derived files of an e-mail (ADR-0048 §6): for the agents only, always text. */
export const ORIGINAL_HTML_FILENAME = 'correo-original.html.txt';
export const FULL_TEXT_FILENAME = 'mensaje-completo.txt';

/** The mailbox a message arrived in, and the organization's mailboxes it is routed among. */
export interface InboundContext {
  readonly tenantId: TenantId;
  readonly access: MailboxAccess;
  readonly mailboxId: string;
  /** The address of the mailbox it arrived in: the domain of a `Message-ID` derived for a message that has none. */
  readonly mailboxAddress: string;
  readonly routes: readonly MailboxRoute[];
}

export interface ProcessInboundEmailDeps {
  readonly mailbox: Mailbox;
  readonly parser: InboundEmailParser;
  readonly directory: MailboxAddressDirectory;
  readonly intake: TicketIntake;
  readonly logger: AppLogger;
  /** The operational metrics (SP-14): each outcome, and the ignored ones by reason. Without it, none. */
  readonly metrics?: Metrics;
  readonly failures: IntakeFailureStore;
  readonly faults: IntakeFaults;
  readonly clock: Clock;
  /** ADR-0061: how a delivery report is read and handed to ticketing before it is ignored. */
  readonly deliveryReports: DeliveryReportDeps;
}

/** ADR-0061 §9: Gmail's own reports come from this address; the metrics tell them from any other sender's, never by the address. */
const GMAIL_REPORTER = 'mailer-daemon@googlemail.com';

const lower = (address: string): string => address.trim().toLowerCase();

/** A message that fails on its own is quarantined once it failed this many times, over at least `MIN_QUARANTINE_SPAN_MS`. */
export const MAX_INTAKE_ATTEMPTS = 5;
/** The attempts of a message must span this long before it is quarantined: a short burst of faults never quarantines anything. */
export const MIN_QUARANTINE_SPAN_MS = 15 * 60 * 1000;
/** Codes ticketing answers for a passing condition: the poll waits and tries again, counting nothing. */
const TRANSIENT_CODES: ReadonlySet<string> = new Set(['CONCURRENT_MODIFICATION']);

/**
 * One message of a mailbox (ADR-0048 §2-6): read, filtered, routed and handed to ticketing, then labelled processed in the mailbox. Mail the mailbox sent
 * itself is not intake and is left alone. Ignored mail (ADR-0024: automatic, bulk, delivery reports, spam; our own mailboxes, §5) is not stored: one log line
 * with the reason and the provider's id, never the sender, subject or body. A message that cannot be read is labelled and logged too. A message ticketing
 * refuses for good is quarantined (`Tasuke/Error`, logged with ids): it stays in the mailbox for a person and never stops it. An outage (the database, a
 * network, a timeout) or a conflict defers the whole poll and counts for nothing. A message that fails on its own (a bug it triggers) is tried again on the
 * next polls and quarantined after `MAX_INTAKE_ATTEMPTS` failures over at least 15 minutes: one poison message never blocks a mailbox.
 * A failure of the provider is answered as it is: the poller stops there and reads it again next time. So an accepted, ignored or quarantined message
 * is counted (SP-14) only once its mark succeeded: a message read again after a failed mark is counted once, when it was handled.
 */
export class ProcessInboundEmail {
  private readonly metrics: Metrics;
  private readonly reports: ReadDeliveryReport;

  constructor(private readonly deps: ProcessInboundEmailDeps) {
    this.metrics = deps.metrics ?? NOOP_METRICS;
    this.reports = new ReadDeliveryReport({ ...deps.deliveryReports, mailbox: deps.mailbox, emails: deps.parser });
  }

  async execute(context: InboundContext, providerMessageId: string): Promise<Result<void, MailboxFailure>> {
    try {
      return await this.handle(context, providerMessageId);
    } catch (error) {
      // An outage defers the poll and counts for nothing; a fault this message causes (a bug it triggers) is bounded, so it never stalls the poller.
      return this.deps.faults.isTransient(error) ? this.deferred(context, providerMessageId, 'OUTAGE') : this.failed(context, { providerMessageId }, 'PROCESS_FAULT');
    }
  }

  private async handle(context: InboundContext, providerMessageId: string): Promise<Result<void, MailboxFailure>> {
    const fetched = await this.deps.mailbox.fetch(context.access, providerMessageId);
    if (fetched.isErr()) return fetched.unwrapErr().kind === 'NOT_FOUND' ? Ok(undefined) : fetched;
    const mail = fetched.unwrap();
    if (mail.sentByMailbox) return Ok(undefined);

    let parsed: ParsedEmail;
    try {
      parsed = await this.deps.parser.parse(mail.raw);
    } catch {
      return this.ignore(context, mail, 'UNREADABLE');
    }
    const reason = ignoreReasonOf(parsed, mail) ?? (parsed.from === null ? 'NO_SENDER' : undefined);
    if (reason === 'DELIVERY_STATUS') return this.deliveryReport(context, mail, parsed);
    if (reason !== undefined) return this.ignore(context, mail, reason);
    const from = lower((parsed.from as NonNullable<ParsedEmail['from']>).address);
    const fromMailbox = withoutPlusTag(from);
    if (fromMailbox !== undefined && (await this.deps.directory.isMailboxAddress(fromMailbox))) return this.ignore(context, mail, 'OWN_MAILBOX');

    let answer: Awaited<ReturnType<TicketIntake['receive']>>;
    try {
      answer = await this.deps.intake.receive(this.commandOf(context, mail, parsed, from));
    } catch (error) {
      // Never the error's text: it may carry personal data.
      return this.deps.faults.isTransient(error) ? this.deferred(context, mail.providerMessageId, 'OUTAGE') : this.failed(context, mail, 'INTAKE_FAULT');
    }
    if (answer.kind === 'REFUSED') return TRANSIENT_CODES.has(answer.code) ? this.deferred(context, mail.providerMessageId, answer.code) : this.quarantine(context, mail, answer.code);
    const marked = await this.deps.mailbox.markProcessed(context.access, mail.providerMessageId);
    if (marked.isOk()) {
      this.metrics.increment(EMAIL_INBOUND_MESSAGES, { outcome: 'ACCEPTED' });
      this.recordCleaning(context, mail, parsed);
    }
    return marked;
  }

  /** ADR-0073 §5: which signal found the signature, and how much the cleaning removed; counters and closed labels only, never the text. */
  private recordCleaning(context: InboundContext, mail: FetchedMail, parsed: ParsedEmail): void {
    if (parsed.signatureSource !== null) {
      this.deps.logger.info('signature_detected', { mailboxId: context.mailboxId, providerMessageId: mail.providerMessageId, source: parsed.signatureSource });
      this.metrics.increment(EMAIL_SIGNATURES_DETECTED, { source: parsed.signatureSource });
    }
    const { links, phones, images } = parsed.cleaning;
    if (links > 0) this.metrics.increment(EMAIL_BODY_CLEANED, { kind: 'link' }, links);
    if (phones > 0) this.metrics.increment(EMAIL_BODY_CLEANED, { kind: 'phone' }, phones);
    if (images > 0) this.metrics.increment(EMAIL_BODY_CLEANED, { kind: 'image' }, images);
  }

  /** A passing condition (an outage, a conflict): the whole poll waits and reads the message again (the cursor stays). Nothing is counted. */
  private deferred(context: InboundContext, providerMessageId: string, code: string): Result<void, MailboxFailure> {
    this.deps.logger.warn('email_intake_deferred', { mailboxId: context.mailboxId, providerMessageId, code });
    this.metrics.increment(EMAIL_INBOUND_MESSAGES, { outcome: 'DEFERRED' });
    return Err({ kind: 'UNAVAILABLE' });
  }

  /**
   * One more failure this message caused: read again on the next poll (the cursor stays) until it failed `MAX_INTAKE_ATTEMPTS` times over at least
   * `MIN_QUARANTINE_SPAN_MS`, then quarantined. A store of the failures that fails itself is an outage: the poll waits, nothing is quarantined.
   */
  private async failed(context: InboundContext, mail: Pick<FetchedMail, 'providerMessageId'>, code: string): Promise<Result<void, MailboxFailure>> {
    const now = this.deps.clock.now();
    let recorded: { readonly attempts: number; readonly since: Date };
    try {
      recorded = await this.deps.failures.recordFailure(context.mailboxId, mail.providerMessageId, now);
    } catch {
      return this.deferred(context, mail.providerMessageId, 'FAILURE_STORE');
    }
    if (recorded.attempts >= MAX_INTAKE_ATTEMPTS && now.getTime() - recorded.since.getTime() >= MIN_QUARANTINE_SPAN_MS) return this.quarantine(context, mail, code);
    this.deps.logger.warn('email_intake_failed', { mailboxId: context.mailboxId, providerMessageId: mail.providerMessageId, code, attempt: recorded.attempts });
    this.metrics.increment(EMAIL_INBOUND_MESSAGES, { outcome: 'FAILED' });
    return Err({ kind: 'UNAVAILABLE' });
  }

  private async quarantine(context: InboundContext, mail: Pick<FetchedMail, 'providerMessageId'>, code: string): Promise<Result<void, MailboxFailure>> {
    this.deps.logger.warn('email_quarantined', { mailboxId: context.mailboxId, providerMessageId: mail.providerMessageId, code });
    const marked = await this.deps.mailbox.markQuarantined(context.access, mail.providerMessageId);
    if (marked.isOk()) this.metrics.increment(EMAIL_INBOUND_MESSAGES, { outcome: 'QUARANTINED' });
    return marked;
  }

  /**
   * ADR-0061 §1-2, §9: a delivery report is read (and maybe handed to ticketing's `RecordReplyDeliveryReport`), then ignored as `DELIVERY_STATUS` with
   * its outcome: never `ReceiveEmail`. A conflict ticketing could not settle defers the poll; any other refusal quarantines the report. A fault while reading
   * it (ticketing, the ledger, a sent copy that cannot be parsed) is answered as a fault of intake: an outage defers, a fault of its own is bounded.
   */
  private async deliveryReport(context: InboundContext, mail: FetchedMail, parsed: ParsedEmail): Promise<Result<void, MailboxFailure>> {
    const sender = parsed.from === null ? null : lower(parsed.from.address);
    let decision: DeliveryReportDecision;
    try {
      decision = await this.reports.read(context, mail.raw, parsed, sender);
    } catch (error) {
      // Never the error's text: it may carry personal data.
      return this.deps.faults.isTransient(error) ? this.deferred(context, mail.providerMessageId, 'OUTAGE') : this.failed(context, mail, 'REPORT_FAULT');
    }
    if (decision.kind === 'MAILBOX') return Err(decision.failure);
    if (decision.kind === 'REFUSED') return TRANSIENT_CODES.has(decision.code) ? this.deferred(context, mail.providerMessageId, decision.code) : this.quarantine(context, mail, decision.code);
    return this.ignore(context, mail, 'DELIVERY_STATUS', { outcome: decision.outcome, source: sender === GMAIL_REPORTER ? 'gmail' : 'remote' });
  }

  private async ignore(context: InboundContext, mail: FetchedMail, reason: IgnoreReason, report?: { readonly outcome: DeliveryReportOutcome; readonly source: 'gmail' | 'remote' }): Promise<Result<void, MailboxFailure>> {
    // ADR-0024 §1: the reason and the technical id only (and a report's closed outcome); the operational metrics count it by reason.
    this.deps.logger.info('email_ignored', { mailboxId: context.mailboxId, providerMessageId: mail.providerMessageId, reason, ...(report === undefined ? {} : { report: report.outcome, source: report.source }) });
    const marked = await this.deps.mailbox.markProcessed(context.access, mail.providerMessageId);
    if (marked.isErr()) return Err(marked.unwrapErr());
    this.metrics.increment(EMAIL_INBOUND_MESSAGES, { outcome: 'IGNORED' });
    this.metrics.increment(EMAIL_IGNORED_MESSAGES, { reason });
    if (report !== undefined) this.metrics.increment(EMAIL_DELIVERY_REPORTS, report);
    return Ok(undefined);
  }

  private commandOf(context: InboundContext, mail: FetchedMail, parsed: ParsedEmail, from: string): ReceiveEmailCommand {
    const mailboxAddresses = context.routes.flatMap((route) => route.addresses);
    const isMailbox = (address: string): boolean => mailboxAddresses.includes(withoutPlusTag(address) ?? address);
    const recipients = [...parsed.to, ...parsed.cc].map((address) => lower(address.address));
    const references = [...parsed.inReplyTo, ...[...parsed.references].reverse()].filter((id, index, all) => all.indexOf(id) === index);
    const { body, truncated } = truncatedBody(parsed.text);
    // ADR-0048 §6, ADR-0073: the offsets are measured on the whole text; what the cut leaves out (or splits) is dropped.
    const kept = truncated ? body.length - TRUNCATION_MARK.length : body.length;
    const quoteStart = parsed.quoteStart !== null && parsed.quoteStart < kept ? parsed.quoteStart : null;
    const signatureStart = parsed.signatureStart !== null && parsed.signatureStart < (quoteStart ?? kept) ? parsed.signatureStart : null;
    const inlineImages = parsed.inlineImages.filter((marker) => marker.start + marker.length <= kept).map((marker) => ({ start: marker.start, length: marker.length, contentId: marker.contentId }));
    const links = parsed.links.filter((link) => link.hiddenStart + link.hiddenLength <= kept).map(({ start, length, hiddenStart, hiddenLength, href }) => ({ start, length, hiddenStart, hiddenLength, href }));
    const tables = parsed.tables.filter((table) => table.start + table.length <= kept).map(({ start, length }) => ({ start, length })); // ADR-0137 §5: one the cut reaches goes, the text stays
    // ADR-0167 §1: they cover the body to its end, so the last one the cut leaves runs to it.
    const quoted = parsed.quotedMessages.filter((message) => message.textStart <= kept);
    const quotedMessages = quoted.map((message, index) => (index === quoted.length - 1 ? { ...message, length: body.length - message.start } : message));
    const derived = [
      ...(parsed.html === null ? [] : [{ filename: ORIGINAL_HTML_FILENAME, content: new TextEncoder().encode(parsed.html), derived: true, contentId: null, inline: false }]),
      ...(truncated ? [{ filename: FULL_TEXT_FILENAME, content: new TextEncoder().encode(parsed.text), derived: true, contentId: null, inline: false }] : []),
    ];
    return {
      tenantId: context.tenantId,
      mailboxId: context.mailboxId,
      threadId: mail.threadId,
      productId: routeOf(recipients, context.routes, context.mailboxId),
      // ADR-0048 §4: a message without a Message-ID gets one derived from the provider's id.
      messageId: parsed.messageId ?? `gmail-${mail.providerMessageId}@${domainOfAddress(context.mailboxAddress)}`,
      references,
      referencedNumbers: numbersInReferences(references, [...new Set(mailboxAddresses.map(domainOfAddress))]),
      plusNumbers: plusNumbersOf(recipients, mailboxAddresses),
      from: { address: from, displayName: parsed.from?.name ?? null },
      senderAuthenticated: senderAuthenticated(parsed.authenticationResults, from),
      participants: [...new Set(recipients.filter((address) => address !== from && !isMailbox(address)))],
      subject: cleanEmailSubject(parsed.subject),
      body,
      quoteStart,
      signatureStart,
      inlineImages,
      links,
      tables,
      quotedMessages,
      forwardsQuoted: parsed.forwardsQuoted,
      truncated,
      files: [...parsed.attachments.map((file) => ({ filename: file.filename, content: file.content, derived: false, contentId: file.contentId, inline: file.inline })), ...derived],
    };
  }
}
