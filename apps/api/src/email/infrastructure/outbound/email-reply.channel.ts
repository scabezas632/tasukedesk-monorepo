import { attachmentReferencesOf, escapeHtml, textWithoutPanelRedirects, toEmailHtml, toPlainText, withoutPanelRedirects } from '@tasuke/contracts/message-markdown';
import type { MarkdownDocument } from '@tasuke/contracts/message-markdown';
import type { AppLogger } from '../../../shared/application/app-logger.js';
import { documentOf } from '../../../shared/kernel/message-body.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import type { DomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CustomerLanguage, imageLabelOf, QuoteMode } from '../../../shared/kernel/reply-settings.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { TenantId } from '../../../shared/kernel/tenant-id.js';
import type { CustomerReplyChannel, OutboundHistoryMessage, OutboundReply, ReplyDeliveryOutcome } from '../../../ticketing/application/ports/customer-reply.channel.js';
import type { ReplySettingsDirectory } from '../../../ticketing/application/ports/reply-settings.directory.js';
import type { Mailbox, MailboxAccess, SentMail } from '../../application/ports/mailbox.js';
import type { ReplySend, SentReplyLookup } from '../../application/ports/reply-delivery-reports.js';
import { domainOfAddress } from '../../domain/email-address.js';
import type { SupportMailbox } from '../../domain/support-mailbox.js';
import type { SupportMailboxRepository } from '../../domain/support-mailbox.repository.js';
import { composeEmail, replyHtmlOf, replySubjectOf, replyTextOf } from './compose-email.js';
import type { ComposedEmail, HistoryBlock, InlinePart } from './compose-email.js';

/** What a send left in the mailbox, kept by delivery the moment the provider answered (ADR-0048 §9: a retry never sends twice). */
export type SentRecord = SentMail;

/**
 * The sends of the e-mail channel by delivery id and send number (ADR-0061 §3: one record per send, so a resend never finds the earlier send), in the
 * organization of the work in progress. A system notice is sent once: its send number is always 1.
 */
export interface SentReplyLedger {
  find(deliveryId: string, sendNumber: number): Promise<Option<SentRecord>>;
  record(deliveryId: string, sendNumber: number, sent: SentRecord, mailboxId: string): Promise<void>;
}

/** A send as it is looked for when its ticket is erased. */
export interface SentFor extends SentRecord {
  readonly deliveryId: string;
  /** `null` on a row written before the mailbox was recorded. */
  readonly mailboxId: string | null;
}

/** What the removal of the mail of a ticket reads and deletes of the sends (ADR-0191 §7). */
export interface SentReplyCopies {
  sentFor(deliveryIds: readonly string[]): Promise<readonly SentFor[]>;
  /** The deliveries whose mail carries any of these `Message-ID`s. */
  deliveriesOf(messageIdHeaders: readonly string[]): Promise<readonly string[]>;
  forget(deliveryIds: readonly string[]): Promise<void>;
}

export class InMemorySentReplyLedger implements SentReplyLedger, SentReplyLookup, SentReplyCopies {
  private readonly records = new Map<string, SentRecord & { readonly mailboxId: string | null }>();

  sendOf(messageIdHeader: string): Promise<Option<ReplySend>> {
    const found = [...this.records].find(([, sent]) => sent.messageIdHeader === messageIdHeader)?.[0].split('#');
    return Promise.resolve(found?.[0] === undefined ? None : Some({ deliveryId: found[0], sendNumber: Number(found[1]) }));
  }

  find(deliveryId: string, sendNumber: number): Promise<Option<SentRecord>> {
    const found = this.records.get(`${deliveryId.toLowerCase()}#${sendNumber}`);
    if (found === undefined) return Promise.resolve(None);
    const { providerMessageId, threadId, messageIdHeader } = found;
    return Promise.resolve(Some({ providerMessageId, threadId, messageIdHeader }));
  }

  /** `null` as the mailbox of a row written before it was recorded. */
  record(deliveryId: string, sendNumber: number, sent: SentRecord, mailboxId: string | null): Promise<void> {
    this.records.set(`${deliveryId.toLowerCase()}#${sendNumber}`, { ...sent, mailboxId });
    return Promise.resolve();
  }

  sentFor(deliveryIds: readonly string[]): Promise<readonly SentFor[]> {
    return Promise.resolve([...this.records].flatMap(([key, sent]) => {
      const deliveryId = key.split('#')[0] as string;
      return deliveryIds.includes(deliveryId) ? [{ ...sent, deliveryId }] : [];
    }));
  }

  deliveriesOf(messageIdHeaders: readonly string[]): Promise<readonly string[]> {
    return Promise.resolve([...this.records].filter(([, sent]) => sent.messageIdHeader !== null && messageIdHeaders.includes(sent.messageIdHeader)).map(([key]) => key.split('#')[0] as string));
  }

  forget(deliveryIds: readonly string[]): Promise<void> {
    for (const key of [...this.records.keys()]) if (deliveryIds.includes(key.split('#')[0] as string)) this.records.delete(key);
    return Promise.resolve();
  }
}

/**
 * Our `Message-ID` of one send of a reply (ADR-0048 §8, ADR-0061 §3): `NUMBER.<delivery id>@<domain>` on the first send, `NUMBER.<delivery id>-<n>@<domain>`
 * from the second on, a shape the threading of incoming mail still reads the ticket number from.
 */
export function replyMessageIdOf(ticketNumber: string, deliveryId: string, sendNumber: number, domain: string): string {
  const suffix = sendNumber > 1 ? `-${sendNumber}` : '';
  return `${ticketNumber}.${deliveryId.replaceAll('-', '').toLowerCase()}${suffix}@${domain}`;
}

export interface EmailReplyChannelDeps {
  readonly mailboxes: SupportMailboxRepository;
  readonly mailbox: Mailbox;
  readonly settings: ReplySettingsDirectory;
  readonly ledger: SentReplyLedger;
  readonly contexts: DomainContextFactory;
  readonly clock: Clock;
  readonly logger: AppLogger;
  /** The organization of the delivery in progress (the scheduler runs it inside it). */
  readonly tenantId: () => TenantId;
  /** The origin the panel of the organization of the delivery in progress is served from; `undefined` when the installation does not know it (ADR-0108 §8). */
  readonly panelOrigin: () => Promise<string | undefined>;
}

/**
 * ADR-0108 §8: what the customer reads never goes through the panel's redirect page, which an agent brings along when they copy a message shown in the panel and
 * which only an agent's session opens. Without a known panel, what the agent wrote leaves as it is.
 */
interface CustomerReading {
  readonly document: (markdown: string) => MarkdownDocument;
  readonly text: (text: string) => string;
}

const customerReadingOf = (panelOrigin: string | undefined): CustomerReading =>
  panelOrigin === undefined
    ? { document: documentOf, text: (text) => text }
    : { document: (markdown) => withoutPanelRedirects(documentOf(markdown), panelOrigin), text: (text) => textWithoutPanelRedirects(text, panelOrigin) };

/** How long a reply waits when its product has no connected mailbox: the channel is asked again then (no attempt spent). */
const NO_MAILBOX_WAIT_MS = 60_000;

/** A file of the reply with its bytes read. */
interface ReadFile {
  readonly attachmentId: string;
  readonly filename: string;
  readonly contentType: string;
  readonly content: Uint8Array;
}

/**
 * The text, the HTML and the files of a MARKDOWN reply (ADR-0087 §7). Body and signature are read as markdown (assumption A7), and each part is written from
 * the same documents: the text derived from them (images by their label in the customer's language, files by their name), the HTML written by the subset's
 * own renderer. Each image the body shows (one of the reply's files) and each image of the signature that could be read is a `cid:` part next to the HTML,
 * and only there; the rest of the files (named in the body, or not referenced) are attached as before. An image without its bytes reads as its label.
 */
function markdownContentOf(
  reply: OutboundReply,
  files: readonly ReadFile[],
  context: { readonly language: CustomerLanguage; readonly quote: { readonly body: string; readonly at: Date } | null; readonly messageId: string; readonly history: readonly HistoryBlock[]; readonly reading: CustomerReading },
): Pick<ComposedEmail, 'text' | 'attachments' | 'html'> {
  const label = imageLabelOf(context.language);
  const body = context.reading.document(reply.body);
  const signature = reply.signature === null || reply.signature.trim() === '' ? null : context.reading.document(reply.signature);
  const shown = new Set(attachmentReferencesOf(body).images);
  const bodyImages = files.filter((file) => shown.has(file.attachmentId));
  // One Content-ID per part, never an id of ours that two parts could share (a body file and a signature file are different stores).
  const related: InlinePart[] = [...bodyImages, ...reply.signatureImages].map((image, index) => ({ contentId: `image${String(index + 1)}.${context.messageId}`, filename: image.filename, contentType: image.contentType, content: image.content }));
  const sourcesOf = (images: readonly { readonly attachmentId: string }[], offset: number): ((attachmentId: string) => string | undefined) => {
    const sources = new Map(images.map((image, index) => [image.attachmentId, `cid:${related[offset + index]?.contentId ?? ''}`]));
    return (attachmentId) => sources.get(attachmentId);
  };
  const bodySource = sourcesOf(bodyImages, 0);
  const signatureSource = sourcesOf(reply.signatureImages, bodyImages.length);
  const pieces = { ticketNumber: reply.ticketNumber, language: context.language, quote: context.quote, history: context.history, fieldsLink: reply.fieldsLink };
  return {
    text: replyTextOf({ ...pieces, body: toPlainText(body, { image: label }), signature: signature === null ? null : toPlainText(signature, { image: label }) }),
    html: {
      body: replyHtmlOf({ ...pieces, body: toEmailHtml(body, { imageSource: bodySource, imageLabel: label }), signature: signature === null ? null : toEmailHtml(signature, { imageSource: signatureSource, imageLabel: label }) }),
      related,
    },
    attachments: files.filter((file) => !shown.has(file.attachmentId)).map(({ filename, contentType, content }) => ({ filename, contentType, content })),
  };
}

/**
 * The conversation under a reply (ADR-0141 §5), each message rendered for the text part and for the HTML part from its own format: a markdown reply by the subset's
 * renderer, anything else as plain text, escaped. An image of a message reads as its label: its bytes never travel, only the names of the files.
 */
function historyBlocksOf(history: readonly OutboundHistoryMessage[], language: CustomerLanguage, reading: CustomerReading): HistoryBlock[] {
  const label = imageLabelOf(language);
  return history.map((message) => {
    const rendered =
      message.bodyFormat === 'MARKDOWN'
        ? (() => {
            const document = reading.document(message.body);
            return { text: toPlainText(document, { image: label }), html: toEmailHtml(document, { imageSource: () => undefined, imageLabel: label }) };
          })()
        : (() => {
            const text = reading.text(message.body);
            return { text, html: text.split('\n').map(escapeHtml).join('<br>') };
          })();
    return { author: message.author, at: message.at, files: message.attachmentNames, ...rendered };
  });
}

/**
 * The customer channel of e-mail tickets (ADR-0048 §8-9, golden rules 1 and 2): `DeliverReply` hands it the one PUBLIC reply it delivers, and it sends it
 * from the connected mailbox of the ticket's product, in the provider's thread of that mailbox when the ticket's mail came through it.
 *
 * - Our `Message-ID` is `<NUMBER.<delivery id>@<domain of the mailbox>>`, with `-<n>` before the `@` from the second send on (ADR-0061 §3): the same for
 *   every attempt of one send and different for each send, so an attempt whose outcome is unknown is looked for before sending again, only among this send's, first in what this channel recorded the moment a send returned, then in the mailbox's Sent mail by that `Message-ID`
 *   (`rfc822msgid:`). If Gmail replaced our `Message-ID` AND the answer of the send was lost, the search cannot find it and the reply is sent again: the gap
 *   to check against real Gmail during the pilot.
 * - No connected mailbox (none configured, disconnected, revoked): UNAVAILABLE, the reply waits without spending attempts. A revoked grant found here
 *   disconnects the mailbox.
 * - A reply of a ticket that did not come by e-mail is never sent here (PERMANENT_FAILURE, logged).
 * - Quota, 429, 5xx, network: TRANSIENT_FAILURE (retried 1, 5 and 15 minutes later). An invalid recipient or a refused message: PERMANENT_FAILURE.
 */
export class EmailReplyChannel implements CustomerReplyChannel {
  constructor(private readonly deps: EmailReplyChannelDeps) {}

  async deliver(reply: OutboundReply): Promise<ReplyDeliveryOutcome> {
    const { clock, ledger } = this.deps;
    // Only e-mail tickets leave by e-mail: a reply of the widget or the API is read where it was written (DeliverReply never hands one over; never sent here).
    if (reply.source !== 'EMAIL') {
      this.deps.logger.warn('email_channel_not_email', { deliveryId: reply.deliveryId });
      return { kind: 'PERMANENT_FAILURE', reason: 'MESSAGE_REJECTED' };
    }
    const wait: ReplyDeliveryOutcome = { kind: 'UNAVAILABLE', until: new Date(clock.now().getTime() + NO_MAILBOX_WAIT_MS) };
    const found = await this.deps.mailboxes.findByProduct(reply.productId);
    const mailbox = found.isSome() ? found.unwrap() : undefined;
    const refreshToken = mailbox?.refreshToken ?? null;
    if (mailbox === undefined || !mailbox.isConnected || refreshToken === null) return wait;
    const access: MailboxAccess = { tenantId: this.deps.tenantId(), mailboxId: mailbox.id, refreshToken };
    const messageId = replyMessageIdOf(reply.ticketNumber, reply.deliveryId, reply.sendNumber, domainOfAddress(mailbox.address));

    if (reply.previousAttemptUncertain) {
      const recorded = await ledger.find(reply.deliveryId, reply.sendNumber);
      if (recorded.isSome()) return { kind: 'SENT', emailMessageId: recorded.unwrap().messageIdHeader ?? messageId };
      const searched = await this.deps.mailbox.findSent(access, messageId);
      if (searched.isErr()) return this.failed(searched.unwrapErr(), mailbox, wait);
      if (searched.unwrap().isSome()) {
        const sent = searched.unwrap().unwrap();
        await ledger.record(reply.deliveryId, reply.sendNumber, sent, mailbox.id);
        return { kind: 'SENT', emailMessageId: sent.messageIdHeader ?? messageId };
      }
    }

    const raw = await this.compose(reply, mailbox, messageId);
    const threadId = reply.conversation?.threads.find((thread) => thread.mailboxId === mailbox.id)?.threadId ?? null;
    const sent = await this.deps.mailbox.send(access, { raw, threadId });
    if (sent.isErr()) {
      const failure = sent.unwrapErr();
      if (failure.kind === 'REJECTED') return { kind: 'PERMANENT_FAILURE', reason: failure.reason };
      return this.failed(failure, mailbox, wait);
    }
    await ledger.record(reply.deliveryId, reply.sendNumber, sent.unwrap(), mailbox.id).catch(() => undefined); // the Sent search covers a record that could not be written
    if (sent.unwrap().messageIdHeader !== null && sent.unwrap().messageIdHeader !== messageId) this.deps.logger.warn('email_message_id_replaced', { mailboxId: mailbox.id, deliveryId: reply.deliveryId });
    return { kind: 'SENT', emailMessageId: sent.unwrap().messageIdHeader ?? messageId };
  }

  private async compose(reply: OutboundReply, mailbox: SupportMailbox, messageId: string): Promise<Uint8Array> {
    const settings = await this.deps.settings.replySettingsFor(reply.productId);
    const language = settings.isSome() ? settings.unwrap().customerLanguage : CustomerLanguage.ES;
    // ADR-0073 §3: no quote nor its header unless the product asks for it; a product whose settings cannot be read gets the default, none.
    const quotes = settings.isSome() && settings.unwrap().quoteMode === QuoteMode.LAST_CUSTOMER_MESSAGE;
    const conversation = reply.conversation;
    const [local = '', domain = ''] = mailbox.address.split('@');
    const files: ReadFile[] = [];
    for (const file of reply.attachments) {
      const chunks: Uint8Array[] = [];
      for await (const chunk of await file.open()) chunks.push(chunk);
      files.push({ attachmentId: file.attachmentId, filename: file.filename, contentType: file.contentType, content: Buffer.concat(chunks) });
    }
    const reading = customerReadingOf(await this.deps.panelOrigin());
    // ADR-0141 §5: a reply that carries the conversation shows it in place of the quote.
    const history = historyBlocksOf(conversation?.history ?? [], language, reading);
    const quote = quotes && history.length === 0 ? (conversation?.quote ?? null) : null;
    // ADR-0087 §7: a PLAIN reply (stored before, or written in Slack before decision D2) leaves as before, text only; a MARKDOWN one as text and HTML.
    const content =
      reply.bodyFormat === 'MARKDOWN'
        ? markdownContentOf(reply, files, { language, quote, messageId, history, reading })
        : { text: replyTextOf({ body: reading.text(reply.body), signature: reply.signature === null ? null : reading.text(reply.signature), ticketNumber: reply.ticketNumber, language, quote, history, fieldsLink: reply.fieldsLink }), attachments: files.map(({ filename, contentType, content: bytes }) => ({ filename, contentType, content: bytes })) };
    return composeEmail({
      from: { name: reply.senderName, address: mailbox.address },
      to: { name: reply.to.displayName, address: reply.to.email },
      cc: conversation?.cc ?? [],
      replyTo: mailbox.plusAddressing ? `${local}+${reply.ticketNumber}@${domain}` : mailbox.address,
      subject: replySubjectOf(reply.customerSubject, language),
      messageId,
      inReplyTo: conversation?.inReplyTo ?? null,
      references: conversation?.references ?? [],
      date: this.deps.clock.now(),
      ...content,
    });
  }

  private async failed(failure: { readonly kind: string; readonly retryAt?: Date }, mailbox: SupportMailbox, wait: ReplyDeliveryOutcome): Promise<ReplyDeliveryOutcome> {
    if (failure.kind === 'REVOKED') {
      const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: this.deps.tenantId(), reason: 'reply-delivery' } });
      if (mailbox.disconnect('REVOKED', ctx)) {
        const saved = await this.deps.mailboxes.save(mailbox);
        if (saved.isOk()) this.deps.logger.warn('mailbox_disconnected', { mailboxId: mailbox.id, reason: 'REVOKED' });
      }
      return wait;
    }
    return failure.retryAt === undefined ? { kind: 'TRANSIENT_FAILURE' } : { kind: 'TRANSIENT_FAILURE', retryAt: failure.retryAt };
  }
}
