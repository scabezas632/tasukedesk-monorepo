import { ESCALATION_NOTICE_SEPARATION_MS } from '../../shared/kernel/escalation-notice-template.js';
import type { EmailConversationRepository } from '../domain/email-conversation.repository.js';
import type { EmailDetails } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketSnapshot } from '../domain/ticket.js';
import { MessageVisibility } from '../domain/ticket-vocabulary.js';
import type { CustomerChannelCheck } from './customer-channel-check.js';
import { isSupportMailbox } from './participant-addresses.js';
import type { SupportAddressDirectory, SystemNoticeLog } from './ports/system-notice.log.js';
import { SystemNoticeKind } from './system-notice.policy.js';
import type { SystemNoticeFacts } from './system-notice.policy.js';

/*
 * What `systemNoticeRefusal` asks of the ticket's mail, read in one way by the notice itself (`SendSystemNotice`) and by the trial of a rule (ADR-0148 §5), which
 * says whether a notice would leave. Reads only.
 */

/**
 * How long an uncertain escalation notice of another window counts as having left (ADR-0053 §4.4): its last hand-over happens within about two hours of
 * its opening (the retries and `NOTICE_UNAVAILABLE_LIMIT_MS`), so one opened more than the 24-hour separation and those two hours ago is over either way.
 */
export const UNCERTAIN_NOTICE_HORIZON_MS = ESCALATION_NOTICE_SEPARATION_MS + 2 * 3_600_000;

/** The e-mail whose sender a notice checks, whether that sender was authenticated, and the `Message-ID`s the notice answers. */
export interface NoticeOrigin {
  readonly email: EmailDetails | undefined;
  readonly senderAuthenticated: boolean;
  readonly thread: readonly string[];
}

export interface OpeningOriginDeps {
  readonly messages: Pick<MessageRepository, 'findByTicket'>;
  readonly conversations: Pick<EmailConversationRepository, 'findByTicket'>;
}

/**
 * The origin of a notice that checks the e-mail that opened the ticket (ADR-0053 §4.7) and answers the thread as a reply does (ADR-0048 §8): the `Message-ID`s of
 * the PUBLIC messages the customer has seen (theirs and the replies that left). Never an internal note.
 */
export async function openingOriginOf(deps: OpeningOriginDeps, ticketId: string): Promise<NoticeOrigin> {
  const seen = (await deps.messages.findByTicket(ticketId, { visibility: MessageVisibility.PUBLIC })).filter((message) => message.deliveryStatus === undefined || message.deliveryStatus === 'SENT');
  const opening = seen.find((message) => message.deliveryStatus === undefined && message.toSnapshot().email !== undefined);
  const email = opening?.toSnapshot().email ?? undefined;
  const thread = seen.flatMap((message) => message.emailMessageId ?? message.knownMessageIds); // an imported message stands for the source's notifications (ADR-0078 §6)
  if (email !== undefined) return { email, senderAuthenticated: email.senderAuthenticated, thread };
  // ADR-0095 sections 4 and 10: a ticket a move or a split into another product opened starts with copies, which keep no e-mail facts; the conversation
  // copied with them says whether its sender was authenticated. A ticket with neither is never sent a notice. It holds for the three kinds alike: the
  // escalation notice and the satisfaction survey reach the same customer on the ticket the case became, as a rule's notice does.
  const conversation = await deps.conversations.findByTicket(ticketId);
  return { email, senderAuthenticated: conversation.isSome() && conversation.unwrap().toSnapshot().senderAuthenticated, thread };
}

export interface RecipientFactsDeps {
  readonly addresses: SupportAddressDirectory;
  readonly channelCheck: Pick<CustomerChannelCheck, 'isReadOnly'>;
}

/** Who the notice goes to, whether it is one of our own mailboxes, and whether the ticket's mailbox may send. */
export async function recipientFactsOf(deps: RecipientFactsDeps, ticket: TicketSnapshot): Promise<Pick<SystemNoticeFacts, 'recipient' | 'recipientIsMailbox' | 'mailboxReadOnly'>> {
  const recipient = ticket.contact.email;
  return {
    recipient,
    recipientIsMailbox: await isSupportMailbox(deps.addresses, recipient),
    mailboxReadOnly: await deps.channelCheck.isReadOnly({ id: ticket.id, source: ticket.source, productId: ticket.productId }),
  };
}

/**
 * ADR-0053 §4.4: an escalation notice of the ticket left within the last 24 hours, whatever its window, the notices of the rules that stand for it
 * included (ADR-0085 §9). One of another window than `recordId` that may have left without an answer (handed over, still pending its retry), opened within
 * `UNCERTAIN_NOTICE_HORIZON_MS`, counts as left now: its retry is then skipped as WINDOW_CLOSED, so it is never known, and two notices to the customer within
 * 24 hours are worse than one (at most once).
 */
export async function notifiedRecently(log: Pick<SystemNoticeLog, 'lastSentAt' | 'uncertainOther'>, ticketId: string, recordId: string, now: Date): Promise<boolean> {
  const last = await log.lastSentAt(ticketId, SystemNoticeKind.ESCALATION_NOTICE);
  if (last !== undefined && now.getTime() - last.getTime() < ESCALATION_NOTICE_SEPARATION_MS) return true;
  return log.uncertainOther(ticketId, SystemNoticeKind.ESCALATION_NOTICE, recordId, new Date(now.getTime() - UNCERTAIN_NOTICE_HORIZON_MS));
}
