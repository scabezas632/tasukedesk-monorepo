import type { AppLogger } from '../../shared/application/app-logger.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { domainOfAddress, withoutPlusTag } from '../domain/email-address.js';
import { cleanEmailSubject, ignoreReasonOf, numbersInReferences, plusNumbersOf, routeOf, senderAuthenticated, truncatedBody } from './inbound-rules.js';
import type { IgnoreReason, MailboxRoute } from './inbound-rules.js';
import type { IntakeFailureStore } from './ports/intake-failure.store.js';
import type { MailboxAddressDirectory } from './ports/mailbox-address.directory.js';
import type { InboundEmailParser, ParsedEmail } from './ports/inbound-email-parser.js';
import type { FetchedMail, Mailbox, MailboxAccess, MailboxFailure } from './ports/mailbox.js';
import type { ReceiveEmailCommand, TicketIntake } from './ports/ticket-intake.js';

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
  readonly failures: IntakeFailureStore;
  readonly clock: Clock;
}

const lower = (address: string): string => address.trim().toLowerCase();

/** How many times a message whose intake fails (a fault, a conflict) is tried, one poll apart, before it is quarantined. */
export const MAX_INTAKE_ATTEMPTS = 5;
/** Codes ticketing answers for a passing condition: tried again, like a fault. */
const TRANSIENT_CODES: ReadonlySet<string> = new Set(['CONCURRENT_MODIFICATION']);

/**
 * One message of a mailbox (ADR-0048 §2-6): read, filtered, routed and handed to ticketing, then labelled processed in the mailbox. Mail the mailbox sent
 * itself is not intake and is left alone. Ignored mail (ADR-0024: automatic, bulk, delivery reports, spam; our own mailboxes, §5) is not stored: one log line
 * with the reason and the provider's id, never the sender, subject or body. A message that cannot be read is labelled and logged too. A message ticketing
 * refuses for good is quarantined (`Tasuke/Error`, logged with ids): it stays in the mailbox for a person and never stops it. A message whose intake fails
 * (a fault, a conflict) is tried again on the next polls, at most `MAX_INTAKE_ATTEMPTS` times, then quarantined: one poison message never blocks a mailbox.
 * A failure of the provider is answered as it is: the poller stops there and reads it again next time.
 */
export class ProcessInboundEmail {
  constructor(private readonly deps: ProcessInboundEmailDeps) {}

  async execute(context: InboundContext, providerMessageId: string): Promise<Result<void, MailboxFailure>> {
    try {
      return await this.handle(context, providerMessageId);
    } catch {
      // A fault anywhere in handling this message (the store, the directory, a bug): bounded like a fault of intake, so one message never stalls the poller.
      return this.failed(context, { providerMessageId }, 'PROCESS_FAULT');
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
    if (reason !== undefined) return this.ignore(context, mail, reason);
    const from = lower((parsed.from as NonNullable<ParsedEmail['from']>).address);
    const fromMailbox = withoutPlusTag(from);
    if (fromMailbox !== undefined && (await this.deps.directory.isMailboxAddress(fromMailbox))) return this.ignore(context, mail, 'OWN_MAILBOX');

    let answer: Awaited<ReturnType<TicketIntake['receive']>>;
    try {
      answer = await this.deps.intake.receive(this.commandOf(context, mail, parsed, from));
    } catch {
      return this.failed(context, mail, 'INTAKE_FAULT'); // never the error's text: it may carry personal data
    }
    if (answer.kind === 'REFUSED') return TRANSIENT_CODES.has(answer.code) ? this.failed(context, mail, answer.code) : this.quarantine(context, mail, answer.code);
    return this.deps.mailbox.markProcessed(context.access, mail.providerMessageId);
  }

  /** One more failed attempt of the message: read again on the next poll (the cursor stays), until the bound, then quarantined. */
  private async failed(context: InboundContext, mail: Pick<FetchedMail, 'providerMessageId'>, code: string): Promise<Result<void, MailboxFailure>> {
    const attempts = await this.deps.failures.recordFailure(context.mailboxId, mail.providerMessageId, this.deps.clock.now());
    if (attempts >= MAX_INTAKE_ATTEMPTS) return this.quarantine(context, mail, code);
    this.deps.logger.warn('email_intake_failed', { mailboxId: context.mailboxId, providerMessageId: mail.providerMessageId, code, attempt: attempts });
    return Err({ kind: 'UNAVAILABLE' });
  }

  private async quarantine(context: InboundContext, mail: Pick<FetchedMail, 'providerMessageId'>, code: string): Promise<Result<void, MailboxFailure>> {
    this.deps.logger.warn('email_quarantined', { mailboxId: context.mailboxId, providerMessageId: mail.providerMessageId, code });
    return this.deps.mailbox.markQuarantined(context.access, mail.providerMessageId);
  }

  private async ignore(context: InboundContext, mail: FetchedMail, reason: IgnoreReason): Promise<Result<void, MailboxFailure>> {
    // ADR-0024 §1: the reason and the technical id only. The counter of ignored mail by reason is this line until the installation has metrics.
    this.deps.logger.info('email_ignored', { mailboxId: context.mailboxId, providerMessageId: mail.providerMessageId, reason });
    const marked = await this.deps.mailbox.markProcessed(context.access, mail.providerMessageId);
    return marked.isErr() ? Err(marked.unwrapErr()) : Ok(undefined);
  }

  private commandOf(context: InboundContext, mail: FetchedMail, parsed: ParsedEmail, from: string): ReceiveEmailCommand {
    const mailboxAddresses = context.routes.flatMap((route) => route.addresses);
    const isMailbox = (address: string): boolean => mailboxAddresses.includes(withoutPlusTag(address) ?? address);
    const recipients = [...parsed.to, ...parsed.cc].map((address) => lower(address.address));
    const references = [...parsed.inReplyTo, ...[...parsed.references].reverse()].filter((id, index, all) => all.indexOf(id) === index);
    const { body, truncated } = truncatedBody(parsed.text);
    const quoteStart = parsed.quoteStart !== null && parsed.quoteStart < body.length ? parsed.quoteStart : null;
    const derived = [
      ...(parsed.html === null ? [] : [{ filename: ORIGINAL_HTML_FILENAME, content: new TextEncoder().encode(parsed.html), derived: true }]),
      ...(truncated ? [{ filename: FULL_TEXT_FILENAME, content: new TextEncoder().encode(parsed.text), derived: true }] : []),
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
      truncated,
      files: [...parsed.attachments.map((file) => ({ filename: file.filename, content: file.content, derived: false })), ...derived],
    };
  }
}
