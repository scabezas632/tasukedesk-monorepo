import type { AppLogger } from '../../shared/application/app-logger.js';
import { NOOP_METRICS } from '../../shared/application/metrics.js';
import type { Metrics } from '../../shared/application/metrics.js';
import { TaskOutcome } from '../../shared/application/scheduled-task-handler.js';
import type { RetryPolicy } from '../../shared/application/scheduled-task-handler.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import { DeliveryStatus, ReplyFailureReason } from '../domain/message.js';
import type { Message } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { Ticket } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { MessageVisibility, TicketSource } from '../domain/ticket-vocabulary.js';
import { ReplyDeliveryStateError } from '../domain/ticketing.errors.js';
import { moveReply } from './load-reply.js';
import { AttachmentState, ScanStatus } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import type { AttachmentStore } from './ports/attachment.store.js';
import type { CustomerReplyChannel, OutboundAttachment, OutboundConversation, OutboundHistoryMessage, OutboundInlineImage, OutboundReply, ReplyDeliveryOutcome } from './ports/customer-reply.channel.js';
import type { SignatureImages } from './ports/signature-images.port.js';
import { inlineReferencesOf } from '../../shared/kernel/message-body.js';
import { None } from '../../shared/kernel/result.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import type { CommonReplyHolds } from './common-reply-holds.js';
import type { CustomerChannelCheck } from './customer-channel-check.js';
import { isSupportMailbox } from './participant-addresses.js';
import type { ParticipantContactsDirectory } from './ports/participant-contacts.directory.js';
import type { SupportAddressDirectory } from './ports/system-notice.log.js';
import { copyOfReply, copyRoomOf } from './reply-copy.js';
import { REPLIES_FAILED, REPLIES_SENT, REPLY_DELIVERY_DELAY, REPLY_TRANSIENT_FAILURES, REPLY_WAITS_FOR_CHANNEL } from './reply-delivery.metrics.js';
import { replyFieldRequestOf } from './reply-field-request.js';
import type { ReplyFieldRequest, ReplyFieldRequestDeps } from './reply-field-request.js';

/** ADR-0048 §9: the channel is tried four times in all (the first attempt and three retries), 1, 5 and 15 minutes apart. */
export const REPLY_DELIVERY_ATTEMPTS = 4;

/**
 * The scheduler's policy for the task: the four attempts above, plus one run that never calls the channel. A runner that dies during the fourth attempt
 * leaves the reply SENDING; that extra run (at once, after the lease) marks it FAILED instead of leaving it stuck, since the runner fails a task past its
 * last attempt without asking the handler.
 */
export const DELIVER_REPLY_RETRY_POLICY: RetryPolicy = { maxAttempts: REPLY_DELIVERY_ATTEMPTS + 1, delaysMs: [60_000, 300_000, 900_000, 0] };

/**
 * How long a reply waits for the scanner to clear its files, counted from when it was due (ADR-0049 §5). A scan takes seconds; past this the reply fails with
 * `ATTACHMENTS_NOT_CLEARED`, which the panel shows with its resend, instead of waiting unseen forever.
 */
export const SCAN_WAIT_LIMIT_MS = 60 * 60 * 1000;

/** How long a reply waits when the channel says it is unavailable without saying until when. */
export const UNAVAILABLE_CHANNEL_WAIT_MS = 60_000;

/** How often an operator is warned again of a reply that still waits for its channel: once an hour, not once a poll. */
export const CHANNEL_WAIT_WARNING_EVERY_MS = 3_600_000;

export interface DeliverReplyRun {
  readonly tenantId: TenantId;
  readonly messageId: string;
  /** This run's number (1-based), as the scheduler counts it: a pause of an unavailable channel is not one. */
  readonly attempt: number;
}

export interface DeliverReplyDeps {
  readonly tickets: TicketRepository;
  readonly messages: MessageRepository;
  readonly channel: CustomerReplyChannel;
  readonly contexts: DomainContextFactory;
  readonly logger: AppLogger;
  /** The rows and the bytes of the files a reply sends (ADR-0049); without them, a reply with files is a wiring fault. */
  readonly attachments?: AttachmentRepository;
  readonly store?: AttachmentStore;
  /** The e-mail conversations (ADR-0048 §8): who is in copy and where the thread is. Without it, an e-mail reply carries no conversation. */
  readonly conversations?: EmailConversationRepository;
  /** Whether the ticket's mailbox is READ_ONLY (decision of 2026-10-12); without it, no mailbox is. */
  readonly channelCheck?: CustomerChannelCheck;
  /** The operational metrics (SP-14): sent by channel and delay, failed by reason, transient failures and waits. Without it, none. */
  readonly metrics?: Metrics;
  /** The check of a reply held by a common reply (ADR-0076 §5); without it, a held reply is a wiring fault. */
  readonly holds?: Pick<CommonReplyHolds, 'claim' | 'endDelivery'>;
  /** The images of the products' signatures (ADR-0087 §7); without it, a markdown signature that shows one is a wiring fault. */
  readonly signatureImages?: SignatureImages;
  /** ADR-0141 §3: the organization's support mailboxes, checked again at delivery: an addition that became one while the reply waited is left out of the copy. */
  readonly supportAddresses?: SupportAddressDirectory;
  /** ADR-0141 §5, ADR-0127 §1: the names of the participants the product knows, for the authors of the history. Without it, they are left for the channel to label. */
  readonly participantContacts?: ParticipantContactsDirectory;
  /** ADR-0145 §8: what a reply that asks for the missing fields needs; without it, such a reply is a wiring fault. */
  readonly fieldRequests?: ReplyFieldRequestDeps;
}

/**
 * What a reply may quote of the last customer message (ADR-0073 §3-4): its text up to the first of where its signature and its quoted history start, trimmed;
 * `null` when nothing is left. A message kept before ADR-0073 has no signature start, so it is cut at its quoted history only and may keep its signature.
 * Whether the reply quotes it at all is the product's `quoteMode`, which the channel applies.
 */
function quoteOf(message: Message): OutboundConversation['quote'] {
  const text = writtenTextOf(message);
  return text === '' ? null : { body: text, at: message.toSnapshot().createdAt };
}

/** The text a message wrote, cut where its signature or its quoted history starts, trimmed. */
function writtenTextOf(message: Message): string {
  const { body, email } = message.toSnapshot();
  const cuts = [email?.signatureStart, email?.quoteStart].filter((cut): cut is number => typeof cut === 'number');
  return (cuts.length === 0 ? body : body.slice(0, Math.min(...cuts))).trim();
}

/** ADR-0141 §5: the conversation a reply carries is its ticket's last this many public messages. */
export const MAX_HISTORY_MESSAGES = 20;

/**
 * ADR-0141 §5: at most this many characters of text in the history, the newest messages first. The e-mail carries the history twice (text and HTML) and encoded, next
 * to files of up to 18 MB, and has to stay within 25 MB; a message has at most 25 000 characters, so the newest one always fits.
 */
export const MAX_HISTORY_CHARACTERS = 64_000;

/** At most this many `Message-ID`s go in `References`: the newest ones. */
const MAX_REFERENCES = 20;

/**
 * The delivery half of `ReplyToCustomer` (ADR-0008, ADR-0048 §8-9), run by the scheduler task the reply scheduled: the only holder of the outbound customer
 * port (golden rule 1), and it hands that port the one PUBLIC message it delivers (golden rule 2).
 *
 * - It claims the reply first (`SCHEDULED → SENDING`, saved): the claim races the author's cancel on the message version and exactly one wins. A reply
 *   that is CANCELLED, SENT or FAILED is left alone, so a task that runs again never sends twice.
 * - A reply held by a common reply is claimed only once its record says so, in one unit of work with a write on that record (`CommonReplyHolds.claim`): it
 *   waits for the release, and is withdrawn instead of sent when the common reply was undone or never released (ADR-0076 §5).
 * - A reply found SENDING was handed to the channel by an earlier run that may have reached it: the channel is told (`previousAttemptUncertain`) and looks
 *   it up by its delivery id before sending again.
 * - A ticket that came by the widget or the API has no outbound channel: the customer reads the reply where they wrote (ADR-0034), so the reply is
 *   delivered as soon as it is claimed. Only an e-mail ticket goes through the channel.
 * - Outcomes: SENT records `ReplyDelivered`, which every side effect follows (golden rule 4); a permanent failure, or a fourth transient one, records
 *   `ReplyFailed`; a transient failure retries; an unavailable channel waits without spending an attempt.
 * - ADR-0145 §8: a reply that asks for the missing fields leaves with the link to complete them, and the request is recorded once the e-mail left, before the reply says it
 *   was delivered: a run that stops in between records the same request again. When nothing required is missing any more it leaves without the link.
 */
export class DeliverReply {
  private readonly metrics: Metrics;

  constructor(private readonly deps: DeliverReplyDeps) {
    this.metrics = deps.metrics ?? NOOP_METRICS;
  }

  async execute(run: DeliverReplyRun): Promise<TaskOutcome> {
    const { messages, logger } = this.deps;
    const ctx = this.deps.contexts.create({ actor: { type: 'SYSTEM', tenantId: run.tenantId, reason: 'reply-delivery' } });
    const found = await messages.findById(run.messageId);
    if (found.isNone() || found.unwrap().deliveryStatus === undefined) {
      logger.warn('reply_delivery_message_missing', { messageId: run.messageId });
      return TaskOutcome.completed();
    }
    const status = found.unwrap().deliveryStatus;
    if (status !== DeliveryStatus.SCHEDULED && status !== DeliveryStatus.SENDING) return TaskOutcome.completed();

    const previousAttemptUncertain = status === DeliveryStatus.SENDING;
    let reply: Message | undefined;
    if (previousAttemptUncertain) reply = found.unwrap();
    else if (found.unwrap().heldBy !== undefined) {
      // A reply of a common reply leaves only with the others, once its record was released (decision of 2026-10-21): never alone. The claim and the
      // undo both write the record, so exactly one of them wins.
      if (this.deps.holds === undefined) throw new Error('DeliverReply was wired without the holds of the common replies');
      const claim = await this.deps.holds.claim(found.unwrap(), ctx);
      if (claim.kind === 'WAIT') return TaskOutcome.deferred(claim.until);
      reply = claim.kind === 'CLAIMED' ? claim.message : undefined;
    } else reply = await this.claim(run.messageId);
    if (reply === undefined) return TaskOutcome.completed(); // the author cancelled it first
    if (run.attempt > REPLY_DELIVERY_ATTEMPTS) return this.fail(reply, ReplyFailureReason.RETRIES_EXHAUSTED, ctx);

    const loaded = await this.deps.tickets.findById(reply.ticketId);
    if (loaded.isNone()) throw new Error('A reply of a ticket that does not exist'); // a broken store, not an outcome: the runner retries, then fails the task
    const ticket = loaded.unwrap().toSnapshot();
    if (loaded.unwrap().frozen) return this.fail(reply, ReplyFailureReason.DATA_FROZEN, ctx); // ADR-0191 §5: it was waiting when its person was frozen
    if (ticket.source !== TicketSource.EMAIL) return this.delivered(reply, ctx, 'IN_APP');
    // A shadow mailbox (decision of 2026-10-12): a reply that waited when it switched to READ_ONLY never leaves, and is not sent if it switches back.
    if (await this.deps.channelCheck?.isReadOnly(ticket)) return this.fail(reply, ReplyFailureReason.MAILBOX_READ_ONLY, ctx);

    const files = await this.filesOf(reply, run.tenantId);
    if (files === 'EXPIRED') {
      logger.warn('reply_delivery_attachment_expired', { messageId: reply.id });
      return this.fail(reply, ReplyFailureReason.ATTACHMENTS_EXPIRED, ctx);
    }
    if (files === 'INFECTED') return this.fail(reply, ReplyFailureReason.ATTACHMENTS_NOT_CLEARED, ctx);
    if (files === 'HELD') {
      const dueAt = reply.toSnapshot().reply?.sendAt ?? ctx.now;
      if (ctx.now.getTime() - dueAt.getTime() >= SCAN_WAIT_LIMIT_MS) {
        logger.warn('reply_delivery_scan_wait_exhausted', { messageId: reply.id });
        return this.fail(reply, ReplyFailureReason.ATTACHMENTS_NOT_CLEARED, ctx);
      }
      logger.info('reply_delivery_waits_for_scan', { messageId: reply.id });
      return TaskOutcome.deferred(new Date(ctx.now.getTime() + UNAVAILABLE_CHANNEL_WAIT_MS));
    }
    const { body, reply: details } = reply.toSnapshot();
    const productId = details?.productId ?? (ticket.productId as string);
    const signature = details?.signature ?? null;
    const fieldRequest = await this.fieldRequestOf(reply, ticket, run.tenantId, ctx);
    const outbound: OutboundReply = {
      deliveryId: reply.id,
      ticketId: ticket.id,
      ticketNumber: ticket.number,
      productId,
      source: ticket.source,
      customerSubject: ticket.originalSubject,
      body,
      bodyFormat: reply.bodyFormat,
      signature,
      signatureImages: reply.bodyFormat === 'MARKDOWN' && signature !== null ? await this.signatureImagesOf(reply.id, signature, productId, run.tenantId) : [],
      senderName: details?.senderName ?? '',
      to: { displayName: ticket.contact.displayName, email: ticket.contact.email },
      attachments: files,
      sendNumber: details?.sendNumber ?? 1,
      previousAttemptUncertain,
      ...(this.deps.conversations === undefined ? {} : { conversation: await this.conversationOf(ticket, reply) }),
      ...(fieldRequest === undefined ? {} : { fieldsLink: fieldRequest.link }),
    };
    const outcome = await this.handOver(outbound);
    switch (outcome.kind) {
      case 'SENT':
        if (fieldRequest !== undefined) await this.deps.fieldRequests?.log.record(fieldRequest.request);
        return this.delivered(reply, ctx, 'EMAIL', { emailMessageId: outcome.emailMessageId, cc: outbound.conversation?.cc, withoutFieldRequest: fieldRequest === undefined });
      case 'PERMANENT_FAILURE':
        logger.warn('reply_delivery_rejected', { messageId: reply.id, reason: outcome.reason });
        return this.fail(reply, outcome.reason, ctx);
      case 'UNAVAILABLE':
        this.metrics.increment(REPLY_WAITS_FOR_CHANNEL, {});
        await this.waitForChannel(reply.id, ctx);
        return TaskOutcome.deferred(outcome.until ?? new Date(ctx.now.getTime() + UNAVAILABLE_CHANNEL_WAIT_MS));
      case 'TRANSIENT_FAILURE':
        logger.warn('reply_delivery_transient_failure', { messageId: reply.id, attempt: run.attempt });
        this.metrics.increment(REPLY_TRANSIENT_FAILURES, {});
        return run.attempt >= REPLY_DELIVERY_ATTEMPTS ? this.fail(reply, ReplyFailureReason.RETRIES_EXHAUSTED, ctx) : TaskOutcome.retry(outcome.retryAt);
    }
  }

  /**
   * The files of the reply, for the channel to attach (ADR-0049): `HELD` while the scanner is still at one (the reply waits, without spending an attempt),
   * `INFECTED` when it found something (the reply fails: it never leaves with it), `EXPIRED` when the retention claimed or deleted one (ADR-0072 §8: an old
   * reply sent again; it fails for good, explained, instead of being retried forever). A row that is gone is a broken store, a fault.
   */
  private async filesOf(reply: Message, tenantId: TenantId): Promise<readonly OutboundAttachment[] | 'HELD' | 'INFECTED' | 'EXPIRED'> {
    const ids = reply.attachmentIds;
    if (ids.length === 0) return [];
    const { attachments, store } = this.deps;
    if (attachments === undefined || store === undefined) throw new Error('DeliverReply was wired without attachments');
    const rows = await attachments.findByMessages([reply.id]);
    const ordered = ids.map((id) => rows.find((row) => row.id === id));
    if (ordered.some((row) => row === undefined)) throw new Error('A file of a reply is gone from the store');
    const snapshots = ordered.map((row) => (row as NonNullable<typeof row>).toSnapshot());
    const files = snapshots.flatMap((file) => (file.state === AttachmentState.EXPIRING || file.state === AttachmentState.EXPIRED ? [] : [file]));
    if (files.length < snapshots.length) return 'EXPIRED';
    if (files.some((file) => file.scanStatus === ScanStatus.INFECTED)) return 'INFECTED';
    if (files.some((file) => file.scanStatus === ScanStatus.PENDING)) return 'HELD';
    return files.map((file, index) => ({
      attachmentId: file.id,
      filename: file.filename,
      contentType: (ordered[index] as NonNullable<(typeof ordered)[number]>).contentType,
      size: file.size,
      sha256: file.sha256,
      open: async () => {
        const content = await store.open({ tenantId, attachmentId: file.id });
        if (content.isNone()) throw new Error('The bytes of a file of a reply are gone'); // the channel's throw is a transient failure: retried
        return content.unwrap();
      },
    }));
  }

  /**
   * The images the markdown signature of a reply shows (ADR-0087 §5, §7, assumption A7), each once and in order, read from the products context for the
   * e-mail. One that cannot be read (gone, held by the scanner, a store that failed) never stops the reply: it is left out, the e-mail shows its label,
   * and an operator is warned with ids only.
   */
  private async signatureImagesOf(messageId: string, signature: string, productId: string, tenantId: TenantId): Promise<readonly OutboundInlineImage[]> {
    const referenced = inlineReferencesOf(signature, 'MARKDOWN').images;
    if (referenced.length === 0) return [];
    const reader = this.deps.signatureImages;
    if (reader === undefined) throw new Error('DeliverReply was wired without the images of the signatures');
    const images: OutboundInlineImage[] = [];
    for (const attachmentId of referenced) {
      const read = await reader.read({ tenantId, productId, attachmentId }).catch(() => None);
      if (read.isSome()) images.push({ attachmentId, ...read.unwrap() });
      else this.deps.logger.warn('reply_signature_image_unavailable', { messageId, attachmentId });
    }
    return images;
  }

  /** `SCHEDULED → SENDING`, saved before the channel is called. `undefined` when the reply is no longer SCHEDULED (a cancel won the race). */
  private async claim(messageId: string): Promise<Message | undefined> {
    const claimed = await moveReply(this.deps.messages, messageId, (message) => Promise.resolve(message.startSending()));
    if (claimed.isOk()) return claimed.unwrap();
    const error = claimed.unwrapErr();
    if (error instanceof ReplyDeliveryStateError) return undefined;
    throw error; // the version kept moving, or the message vanished: a fault, the runner retries
  }

  /**
   * The reply waits for its channel (no mailbox yet, or a disconnected one): it never fails for that and loses nothing (SP-4 brings the mailbox), but it is
   * visible: the reply says since when it waits (the panel shows it) and an operator is warned the first time and then once an hour, with ids only.
   */
  private async waitForChannel(messageId: string, ctx: DomainContext): Promise<void> {
    const found = await this.deps.messages.findById(messageId);
    if (found.isNone()) return;
    const message = found.unwrap();
    const wait = message.waitForChannel(ctx, CHANNEL_WAIT_WARNING_EVERY_MS);
    if (wait === undefined) return; // it already waits and the operator heard of it within the hour: nothing to write
    const saved = await this.deps.messages.save(message);
    if (saved.isErr()) throw saved.unwrapErr(); // only its runner moves a SENDING reply: a conflict is a fault, and the run is retried
    if (wait.warn) this.deps.logger.warn('reply_delivery_waiting_for_channel', { messageId, waitingMinutes: Math.floor((ctx.now.getTime() - wait.since.getTime()) / 60_000) });
  }

  /** A channel that throws said nothing: as a transient failure (the reply may have left, which the next attempt checks). Never logs the error's text. */
  private async handOver(reply: OutboundReply): Promise<ReplyDeliveryOutcome> {
    try {
      return await this.deps.channel.deliver(reply);
    } catch {
      return { kind: 'TRANSIENT_FAILURE' };
    }
  }

  /** ADR-0145 §8: the request the e-mail of this reply makes; `undefined` for a reply that asks for nothing, or that has nothing to ask for now. */
  private async fieldRequestOf(reply: Message, ticket: ReturnType<Ticket['toSnapshot']>, tenantId: TenantId, ctx: DomainContext): Promise<ReplyFieldRequest | undefined> {
    const id = reply.fieldRequestId;
    if (id === undefined) return undefined;
    if (this.deps.fieldRequests === undefined) throw new Error('DeliverReply was wired without the field requests');
    const made = await replyFieldRequestOf(this.deps.fieldRequests, { id, ticket, tenantId, now: ctx.now });
    if (made === 'LINK_UNAVAILABLE') this.deps.logger.warn('reply_field_request_link_unavailable', { messageId: reply.id }); // it had a key when the reply was written
    return typeof made === 'string' ? undefined : made;
  }

  /** `cc`: the copy the e-mail left with, recorded on the reply for its delivery effects (ADR-0141 §3); none for a reply that did not leave by e-mail. */
  private async delivered(reply: Message, ctx: DomainContext, channel: 'EMAIL' | 'IN_APP', email: { readonly emailMessageId?: string | undefined; readonly cc?: readonly string[] | undefined; readonly withoutFieldRequest?: boolean } = {}): Promise<TaskOutcome> {
    const { emailMessageId, cc, withoutFieldRequest = false } = email;
    let kept: string | undefined;
    await this.move(reply, ctx.now, (message) => {
      const marked = message.markDelivered(ctx, { ...(emailMessageId === undefined ? {} : { emailMessageId }), ...(cc === undefined ? {} : { cc }), withoutFieldRequest });
      kept = message.emailMessageId;
      return marked;
    });
    // The reply left: it is SENT whatever the channel said, but a Message-ID it cannot keep loses the threading by In-Reply-To (the subaddress and the number
    // still thread): said, with ids only, never dropped in silence.
    if (emailMessageId !== undefined && kept !== emailMessageId) this.deps.logger.warn('reply_message_id_not_kept', { messageId: reply.id });
    this.metrics.increment(REPLIES_SENT, { channel });
    const dueAt = reply.toSnapshot().reply?.sendAt;
    if (dueAt !== undefined) this.metrics.observe(REPLY_DELIVERY_DELAY, Math.max(0, ctx.now.getTime() - dueAt.getTime()) / 1000, { channel });
    return TaskOutcome.completed();
  }

  /**
   * The conversation of an e-mail ticket as the reply carries it (ADR-0048 §8): the participants in copy with the reply's own changes (ADR-0141 §3), the provider's
   * threads, the `Message-ID`s the customer has seen and the last message of a customer to quote, or, when the reply asks for it, the public history instead of the
   * quote (§5). Read from the PUBLIC messages only, at the query (golden rule 2): a note never gets here.
   */
  private async conversationOf(ticket: ReturnType<Ticket['toSnapshot']>, reply: Message): Promise<OutboundConversation> {
    const contactAddress = ticket.contact.email;
    const conversation = (await (this.deps.conversations as EmailConversationRepository).findByTicket(ticket.id)).map((found) => ({
      cc: found.copyRecipients(contactAddress),
      threads: found.toSnapshot().threads,
      // The ticket's copy counts the contact when they are a participant: the e-mail never copies more than the copy can keep (ADR-0141 §3).
      room: copyRoomOf(found, contactAddress),
    }));
    const thread = (await this.deps.messages.findByTicket(ticket.id, { visibility: MessageVisibility.PUBLIC })).filter((message) => message.id !== reply.id && (message.deliveryStatus === undefined || message.deliveryStatus === DeliveryStatus.SENT));
    // A message imported from another help desk stands for the notifications the customer got from there (ADR-0078 §6): the first reply answers the latest.
    const seen = thread.flatMap((message) => message.emailMessageId ?? message.knownMessageIds);
    // A customer's message has no delivery; an imported agent's comment has none either, and is never quoted as the customer's.
    const lastCustomer = [...thread].reverse().find((message) => message.deliveryStatus === undefined && message.toSnapshot().author.type === 'CONTACT');
    const history = reply.includesConversation ? await this.historyOf(reply, thread, ticket, conversation.isSome() ? conversation.unwrap().cc : []) : undefined;
    const change = { add: await this.additionsOf(reply), remove: reply.copyChange.remove };
    return {
      cc: conversation.isSome() ? copyOfReply(conversation.unwrap().cc, change, contactAddress, conversation.unwrap().room) : copyOfReply([], change, contactAddress),
      threads: conversation.isSome() ? conversation.unwrap().threads.map((each) => ({ ...each })) : [],
      inReplyTo: seen[seen.length - 1] ?? null,
      references: seen.slice(-MAX_REFERENCES),
      quote: history !== undefined || lastCustomer === undefined ? null : quoteOf(lastCustomer),
      ...(history === undefined ? {} : { history }),
    };
  }

  /**
   * ADR-0141 §5: the messages of the customer's side and the replies that reached the customer, newest first: at most `MAX_HISTORY_MESSAGES`, while their text fits
   * in `MAX_HISTORY_CHARACTERS` (the first one that does not ends it), each with who wrote it and the names of its files. An imported comment, a rule or an
   * integration is never part of it. A message that said nothing but quoted history or a signature is skipped. A participant who is not the contact is named as the
   * panel names them (ADR-0127 §1: only a contact the product knows, among `participants`); otherwise the author is left empty, for the channel to label.
   */
  private async historyOf(reply: Message, thread: readonly Message[], ticket: ReturnType<Ticket['toSnapshot']>, participants: readonly string[]): Promise<readonly OutboundHistoryMessage[]> {
    const said = (message: Message): boolean => writtenTextOf(message) !== '' || message.attachmentIds.length > 0; // only quoted history or a signature: nothing to show
    const textOf = (message: Message): string => {
      const { reply: sent, body } = message.toSnapshot();
      return sent === null ? writtenTextOf(message) : body; // a reply as it was sent; a customer's message without its quoted history and signature
    };
    const shown: Message[] = [];
    let used = 0;
    for (const message of [...thread].reverse()) {
      if (shown.length === MAX_HISTORY_MESSAGES) break;
      const fromCustomer = message.deliveryStatus === undefined && message.toSnapshot().author.type === 'CONTACT' && said(message);
      if (message.deliveryStatus !== DeliveryStatus.SENT && !fromCustomer) continue;
      used += textOf(message).length;
      if (used > MAX_HISTORY_CHARACTERS) break;
      shown.push(message);
    }
    const files = this.deps.attachments === undefined || shown.every((message) => message.attachmentIds.length === 0) ? [] : await this.deps.attachments.findByMessages(shown.map((message) => message.id));
    const names = await this.participantNamesOf(reply, shown, ticket, participants);
    return shown.map((message) => {
      const snapshot = message.toSnapshot();
      const isReply = snapshot.reply !== null;
      const author = isReply ? (snapshot.reply?.senderName ?? '') : snapshot.author.id === ticket.contactId ? ticket.contact.displayName : ((snapshot.author.id === undefined ? undefined : names.get(snapshot.author.id)) ?? '');
      return { author, at: snapshot.createdAt, body: textOf(message), bodyFormat: message.bodyFormat, attachmentNames: files.filter((file) => file.toSnapshot().messageId === message.id).flatMap((file) => file.toSnapshot().filename ?? []) };
    });
  }

  /**
   * The names of the participants who wrote in `shown`, by contact id, as the panel names them (ADR-0127 §1): asked once, and only when someone other than the contact
   * wrote. A directory that fails leaves them unnamed: the reply still leaves.
   */
  private async participantNamesOf(reply: Message, shown: readonly Message[], ticket: ReturnType<Ticket['toSnapshot']>, participants: readonly string[]): Promise<ReadonlyMap<string, string>> {
    const directory = this.deps.participantContacts;
    const othersWrote = shown.some((message) => message.deliveryStatus === undefined && message.toSnapshot().author.id !== ticket.contactId);
    if (directory === undefined || !othersWrote || participants.length === 0 || ticket.productId === null) return new Map();
    try {
      return new Map((await directory.contactsByAddresses(participants, ticket.productId)).map((contact) => [contact.contactId, contact.displayName]));
    } catch {
      this.deps.logger.warn('reply_history_names_unavailable', { messageId: reply.id });
      return new Map();
    }
  }

  /**
   * ADR-0141 §3: the addresses the reply adds that are not, by now, a support mailbox of the organization: one that became one while the reply waited is left out
   * (it would bring the reply back in as a new message), said with ids and a count only.
   */
  private async additionsOf(reply: Message): Promise<readonly string[]> {
    const { add } = reply.copyChange;
    const directory = this.deps.supportAddresses;
    if (directory === undefined || add.length === 0) return add;
    const kept: string[] = [];
    for (const address of add) if (!(await isSupportMailbox(directory, address))) kept.push(address);
    if (kept.length < add.length) this.deps.logger.warn('reply_copy_support_mailboxes_left_out', { messageId: reply.id, count: add.length - kept.length });
    return kept;
  }

  private async fail(reply: Message, reason: ReplyFailureReason, ctx: DomainContext): Promise<TaskOutcome> {
    await this.move(reply, ctx.now, (message) => message.markFailed(reason, ctx));
    this.metrics.increment(REPLIES_FAILED, { reason });
    return TaskOutcome.completed();
  }

  /** A move of a SENDING reply that nobody else moves: a conflict or a state error here is a fault, and the runner retries the run. */
  private async move(reply: Message, now: Date, change: (message: Message) => ReturnType<Message['markDelivered']>): Promise<void> {
    const hold = reply.heldBy;
    // The end of a held reply's delivery: when its common reply was withdrawn meanwhile, the settling runs again to record it (ADR-0076 §5).
    if (hold !== undefined && this.deps.holds === undefined) throw new Error('DeliverReply was wired without the holds of the common replies');
    const moved = hold === undefined || this.deps.holds === undefined ? await moveReply(this.deps.messages, reply.id, (message) => Promise.resolve(change(message))) : await this.deps.holds.endDelivery(reply.id, hold, now, change);
    if (moved.isErr()) throw moved.unwrapErr();
  }
}
