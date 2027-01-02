import { textWithoutPanelRedirects } from '@tasuke/contracts/message-markdown';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { OutboundSystemNotice, SystemNoticeChannel, SystemNoticeOutcome } from '../../../ticketing/application/ports/system-notice.channel.js';
import type { Mailbox, MailboxAccess } from '../../application/ports/mailbox.js';
import { domainOfAddress } from '../../domain/email-address.js';
import type { SupportMailbox } from '../../domain/support-mailbox.js';
import type { SupportMailboxRepository } from '../../domain/support-mailbox.repository.js';
import { composeEmail, replySubjectOf } from './compose-email.js';
import type { SentReplyLedger } from './email-reply.channel.js';

export interface EmailSystemNoticeChannelDeps {
  readonly mailboxes: SupportMailboxRepository;
  readonly mailbox: Mailbox;
  /** The same ledger as the replies': a notice's id is a UUIDv7 of its own, never a reply's. */
  readonly ledger: SentReplyLedger;
  readonly contexts: DomainContextFactory;
  readonly clock: Clock;
  readonly logger: AppLogger;
  /** The organization of the run in progress (the scheduler runs it inside it). */
  readonly tenantId: () => TenantId;
  /** The origin the panel of the organization of the run in progress is served from; `undefined` when the installation does not know it (ADR-0108 §8). */
  readonly panelOrigin: () => Promise<string | undefined>;
}

/** How long a notice waits when its product has no connected mailbox: the channel is asked again then (no attempt spent). */
const NO_MAILBOX_WAIT_MS = 60_000;

/** A notice is never resent: its one send is the first (ADR-0061 §3 numbers the sends of a reply). */
const NOTICE_SEND = 1;

/**
 * The system notice port of e-mail tickets (ADR-0050 §5, ADR-0035 §4, golden rule 1): it sends the text `SendSystemNotice` built (a template with its allowed
 * fields, or a fixed text), and nothing else, from the connected mailbox of the ticket's product, in the provider's thread of the e-mail when it came through it.
 *
 * - An automatic reply (RFC 3834): `Auto-Submitted: auto-replied` and `X-Auto-Response-Suppress: All`, to the ticket's contact only (no copies).
 * - The acknowledgement carries a reply's `Message-ID` with the ticket number (`<NUMBER.<id>@domain>`), `Re:` the customer's subject, and the subaddressed
 *   `Reply-To` when the mailbox has it on (P12), so an answer threads into the ticket. The NOT_SUPPORT notice names no ticket: `<notice.<id>@domain>`, its fixed
 *   subject and the mailbox's own address.
 * - The same safeguards as a reply (ADR-0048 §9): an attempt whose outcome is unknown is looked for by its `Message-ID` before sending again; no connected
 *   mailbox waits; a revoked grant disconnects the mailbox; quota, 429, 5xx and network failures are transient; a refused recipient or message is permanent.
 */
export class EmailSystemNoticeChannel implements SystemNoticeChannel {
  constructor(private readonly deps: EmailSystemNoticeChannelDeps) {}

  async deliver(notice: OutboundSystemNotice): Promise<SystemNoticeOutcome> {
    const { clock, ledger } = this.deps;
    const wait: SystemNoticeOutcome = { kind: 'UNAVAILABLE', until: new Date(clock.now().getTime() + NO_MAILBOX_WAIT_MS) };
    const found = await this.deps.mailboxes.findByProduct(notice.productId);
    const mailbox = found.isSome() ? found.unwrap() : undefined;
    const refreshToken = mailbox?.refreshToken ?? null;
    if (mailbox === undefined || !mailbox.isConnected || refreshToken === null) return wait;
    const access: MailboxAccess = { tenantId: this.deps.tenantId(), mailboxId: mailbox.id, refreshToken };
    const messageId = `${notice.ticketNumber ?? 'notice'}.${notice.noticeId.replaceAll('-', '').toLowerCase()}@${domainOfAddress(mailbox.address)}`;

    if (notice.previousAttemptUncertain) {
      const recorded = await ledger.find(notice.noticeId, NOTICE_SEND);
      if (recorded.isSome()) return { kind: 'SENT', emailMessageId: recorded.unwrap().messageIdHeader ?? messageId };
      const searched = await this.deps.mailbox.findSent(access, messageId);
      if (searched.isErr()) return this.failed(searched.unwrapErr(), mailbox, wait);
      if (searched.unwrap().isSome()) {
        const sent = searched.unwrap().unwrap();
        await ledger.record(notice.noticeId, NOTICE_SEND, sent, mailbox.id);
        return { kind: 'SENT', emailMessageId: sent.messageIdHeader ?? messageId };
      }
    }

    const threadId = notice.thread.threads.find((thread) => thread.mailboxId === mailbox.id)?.threadId ?? null;
    const sent = await this.deps.mailbox.send(access, { raw: this.compose(notice, mailbox, messageId, await this.deps.panelOrigin()), threadId });
    if (sent.isErr()) {
      const failure = sent.unwrapErr();
      if (failure.kind === 'REJECTED') return { kind: 'PERMANENT_FAILURE', reason: failure.reason };
      return this.failed(failure, mailbox, wait);
    }
    await ledger.record(notice.noticeId, NOTICE_SEND, sent.unwrap(), mailbox.id).catch(() => undefined); // the Sent search covers a record that could not be written
    return { kind: 'SENT', emailMessageId: sent.unwrap().messageIdHeader ?? messageId };
  }

  private compose(notice: OutboundSystemNotice, mailbox: SupportMailbox, messageId: string, panelOrigin: string | undefined): Uint8Array {
    const [local = '', domain = ''] = mailbox.address.split('@');
    const subaddressed = notice.ticketNumber !== null && mailbox.plusAddressing;
    return composeEmail({
      from: { name: notice.senderName, address: mailbox.address },
      to: { name: notice.to.displayName, address: notice.to.email },
      cc: [],
      replyTo: subaddressed ? `${local}+${notice.ticketNumber}@${domain}` : mailbox.address,
      // The language only matters for a ticket without a subject: the acknowledgement's language is its template's, and «Re:» is the same in both.
      subject: notice.subject.kind === 'FIXED' ? notice.subject.text : replySubjectOf(notice.subject.customerSubject, 'es'),
      messageId,
      inReplyTo: notice.thread.inReplyTo,
      references: notice.thread.references,
      date: this.deps.clock.now(),
      // ADR-0108 §8: an address copied from the panel leads the customer where its redirect page leads, which only an agent's session opens.
      text: panelOrigin === undefined ? notice.text : textWithoutPanelRedirects(notice.text, panelOrigin),
      attachments: [],
      autoReplied: true,
    });
  }

  private async failed(failure: { readonly kind: string; readonly retryAt?: Date }, mailbox: SupportMailbox, wait: SystemNoticeOutcome): Promise<SystemNoticeOutcome> {
    if (failure.kind === 'REVOKED') {
      const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: this.deps.tenantId(), reason: 'system-notice' } });
      if (mailbox.disconnect('REVOKED', ctx)) {
        const saved = await this.deps.mailboxes.save(mailbox);
        if (saved.isOk()) this.deps.logger.warn('mailbox_disconnected', { mailboxId: mailbox.id, reason: 'REVOKED' });
      }
      return wait;
    }
    return failure.retryAt === undefined ? { kind: 'TRANSIENT_FAILURE' } : { kind: 'TRANSIENT_FAILURE', retryAt: failure.retryAt };
  }
}
