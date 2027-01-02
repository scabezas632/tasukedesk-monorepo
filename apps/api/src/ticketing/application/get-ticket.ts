import type { McpOAuthClientId } from '@tasuke/contracts/mcp-client-ids';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { frozenMarkOf, isWithheldFrom } from '../../shared/kernel/frozen-data.js';
import type { MessageBodyFormat, QuotedMessageSpan } from '../../shared/kernel/message-body.js';
import { DEFAULT_REPLY_SETTINGS, imageLabelOf } from '../../shared/kernel/reply-settings.js';
import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import { AttachmentState, ScanStatus } from '../domain/attachment.js';
import type { Attachment } from '../domain/attachment.js';
import type { AttachmentRepository } from '../domain/attachment.repository.js';
import { isFileOfField } from '../domain/custom-field-files.js';
import type { BounceCode, DeliveryStatus, Message, RejectedAttachmentReason, ReplyFailureReason } from '../domain/message.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { copyQuotedMessages, quotedMessagesField } from '../domain/quoted-messages.js';
import type { SystemContext } from '../domain/system-context.js';
import { customerEditableCustomFields, customerVisibleCustomFields, customFieldValuesAfter } from '../domain/ticket-custom-fields.js';
import type { CustomerEditableCustomField, TicketCustomFieldValue } from '../domain/ticket-custom-fields.js';
import type { CustomFieldFormDirectory, HostFieldOption } from './ports/custom-field-form.directory.js';
import { customerSubjectOf, importedSourceOf } from '../domain/ticket.js';
import type { ImportedSource, Ticket, TicketSnapshot } from '../domain/ticket.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import { TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { MessageVisibility } from '../domain/ticket-vocabulary.js';
import type { DiscardReason, TicketOriginKind, TicketPriority, TicketSource } from '../domain/ticket-vocabulary.js';
import { shownTicket } from './frozen-ticket.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { OriginCustomers, OriginCustomerView } from './origin-customers.js';
import type { ContactAddressBounce, ContactDirectory } from './ports/contact.directory.js';
import type { EscalatedTeamsReader } from './ports/escalated-teams.reader.js';
import type { ReplySettingsDirectory } from './ports/reply-settings.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy, TicketReader } from './ticket-access.policy.js';
import { withGroupMembers } from './group-reach.js';
import type { GroupMembers } from './group-reach.js';
import { readerOfTicket } from './ticket-reader.js';
import type { ChannelTicket, CustomerChannelCheck } from './customer-channel-check.js';
import { customerStatusCategoryOf } from './customer-status-category.js';
import type { AppLogger } from '../../shared/application/app-logger.js';
import type { TicketSlaDetailView, TicketSlaReadout } from './ticket-sla-readout.js';
import type { AutomationTicketLimitReader } from './ports/automation-ticket-limit.reader.js';
import type { TicketSplitsReader } from './ports/ticket-splits.reader.js';

/**
 * A file of a message as its readers see it (ADR-0049): never where its bytes are. The name is personal data, for whoever reads the message only; it is `null`
 * once the file expired (ADR-0072 §8), which is exactly when `expiredAt` is set.
 */
export interface AttachmentView {
  readonly id: string;
  readonly filename: string | null;
  readonly expiredAt: Date | null;
  readonly contentType: string;
  readonly size: number;
  readonly scanStatus: ScanStatus;
  /** Made by Tasuke from an e-mail (ADR-0048 §6): agents only. Set for the agents' view only. */
  readonly derived?: boolean;
  /** ADR-0095 §4: the copy of a file of a moved or split ticket whose bytes are not copied yet («copiando»). Agents only: the customer never sees such a file. */
  readonly copying?: true;
  /** ADR-0143 §3, §4: the `FILE` custom field the file is in now, so the panel can label a file of the first message with it; absent for a file in no field. */
  readonly customFieldId?: string;
}

/** ADR-0143 §3, §12: a file of a `FILE` custom field's value: what its row says (the name is personal data, `null` once it expired), never where its bytes are. */
export interface FieldFileView {
  readonly id: string;
  readonly filename: string | null;
  readonly size: number;
  readonly contentType: string;
  readonly expired: boolean;
  /** ADR-0143 §9: only for the agents, while the copy a move or a split made of it waits for its bytes. */
  readonly copying?: true;
  /** ADR-0195 §3: the scanner could not look into it, so whoever downloads it is asked first. */
  readonly unscannable?: true;
}

/**
 * ADR-0194 §3, §4: a file of the customer that nobody may download, as they read it: the scanner has not answered yet (`CHECKING`), or it found something
 * (`NOT_ACCEPTED`: what, they are never told). The name is personal data.
 */
export interface HeldFileView {
  readonly id: string;
  readonly filename: string;
  readonly size: number;
  readonly contentType: string;
  readonly state: 'CHECKING' | 'NOT_ACCEPTED';
}

/**
 * A value a view carries: a `FILE` value also has its `files`, read from the attachments (the value itself is the list of their ids) and, for the customer, the
 * ones the scanner holds back apart (`heldFiles`, absent when there is none).
 */
export type TicketCustomFieldView = TicketCustomFieldValue & { readonly files?: readonly FieldFileView[]; readonly heldFiles?: readonly HeldFileView[] };

/**
 * ADR-0095 §5, §10: another ticket by its number, which whoever reads this ticket sees, and by its id only for whoever also reads that one (ADR-0017); `null`
 * for anyone else, whose link would answer 404.
 */
export interface TicketLinkView {
  readonly number: string;
  readonly ticketId: string | null;
}

export interface GetTicketQuery {
  readonly actor: ActorRef;
  readonly ticketId: string;
  /**
   * ADR-0118 §7, a customer's read only: the options the verified token of THIS request signed for HOST fields, by key, so the fields they may edit carry them. Absent:
   * the token brought none, and a HOST field is neither editable nor read by the customer. Data, never authorization (golden rule 9).
   */
  readonly hostOptions?: Readonly<Record<string, readonly HostFieldOption[]>>;
}

/**
 * What the customer who owns a ticket sees: the ticket and its PUBLIC messages (of the agents' replies, only those that were SENT), and nothing more. Its subject in the customer's own words and the category of its
 * status (ADR-0043), never the status's name or id; no assignee, no team, no counters (they would tell the customer how many internal notes there are) and no time of
 * the last activity (it moves when a note is added). `author` says who wrote it, not who.
 */
export interface CustomerTicketView {
  readonly viewer: 'CONTACT';
  readonly id: string;
  readonly number: string;
  readonly createdAt: Date;
  /** The original subject, else the excerpt of the first message (`customerSubjectOf`): never the help desk's rewrite (golden rule 2). */
  readonly subject: string;
  /** The category of the status; of a discarded ticket, the one it had (the customer is not told of the discard, ADR-0024). */
  readonly statusCategory: StatusCategory;
  /** When the ticket last entered a SOLVED-category status (ADR-0107 §15: «Resuelta el 24 oct»), present only while the customer reads it as SOLVED. */
  readonly solvedAt?: Date;
  /** Each message with the files the customer may download (ADR-0049 §4). One of theirs the scanner holds back is apart (`heldAttachments`, absent when there is none). */
  readonly messages: ReadonlyArray<{
    readonly id: string;
    readonly author: 'CUSTOMER' | 'SUPPORT';
    readonly body: string;
    readonly createdAt: Date;
    readonly attachments: readonly AttachmentView[];
    readonly heldAttachments?: readonly HeldFileView[];
  }>;
  /** ADR-0118 §10: the values of the active fields visible to the customer and not hidden for the ticket's topic; optional so that a view built by hand has none. */
  readonly customFields?: readonly TicketCustomFieldView[];
  /** ADR-0118 §10: those same fields with how they are shown and whether they may be left empty, empty ones included: what the customer may edit. */
  readonly editableCustomFields?: readonly CustomerEditableCustomField[];
}

/**
 * What an agent that sees the ticket reads: its facts, the requester WITHOUT an address (golden rule 7: minimal personal data,
 * and the panel does not need it to work a ticket) and every message with its visibility and author.
 */
export interface AgentTicketView extends Partial<ImportedSource> {
  readonly viewer: 'AGENT';
  readonly id: string;
  readonly number: string;
  readonly productId: string;
  readonly ownerTeamId: string;
  readonly assigneeId: string | null;
  readonly statusId: string;
  readonly statusCategory: StatusCategory;
  readonly workflowVersion: number;
  readonly priority: TicketPriority;
  readonly topicId: string | null;
  readonly source: TicketSource;
  /** `addressBounce`: present only while a reply to the contact's current address bounced (ADR-0061 §8), its date and code; never the address. */
  readonly contact: { readonly contactId: string; readonly displayName: string; readonly companyId: string | null; readonly addressBounce?: ContactAddressBounce };
  /** ADR-0147: on an internal request, the customer of the ticket it came from; `contact` stays the agent who opened it. Absent on any other ticket. */
  readonly originCustomer?: OriginCustomerView;
  readonly createdAt: Date;
  readonly lastMessageAt: Date;
  readonly messageCount: number;
  /** What the ticket is about, in the creator's words or the help desk's rewrite (ADR-0039), or `null`. Internal: the customer's view never carries it. */
  readonly subject: string | null;
  /** The subject the ticket was opened with (ADR-0043): what the customer reads, so the panel can say when it differs from `subject`. */
  readonly originalSubject: string | null;
  /** The first characters of the first customer message (ADR-0039). */
  readonly excerpt: string;
  /** Why and when the ticket was discarded (ADR-0024), `null` when it was not. Of a discarded ticket the status above is the one it had. */
  readonly discard: { readonly reason: DiscardReason; readonly discardedAt: Date } | null;
  /** ADR-0191 §4: when the data of its person was erased: what is left are its figures. Absent for any other ticket. */
  readonly erasedAt?: Date;
  /** ADR-0191 §5: since when its data are frozen. Absent for any other ticket, and for one that was erased. */
  readonly frozenAt?: Date;
  /** ADR-0191 §5: this agent is shown its figures alone. Absent for the privacy officer, who reads it whole. */
  readonly contentWithheld?: true;
  /** ADR-0035, ADR-0095 §5, §10: where the ticket came from (a follow-up, a split, a move); absent for a ticket born on its own or whose origin is not found. */
  readonly origin?: TicketLinkView & { readonly kind: TicketOriginKind };
  /** ADR-0095 §5: of a ticket discarded as MOVED, the ticket the move opened in the other product («Movido a IBU-1042»). */
  readonly movedTo?: TicketLinkView;
  /** ADR-0086 §4: when true, the ticket never receives a satisfaction survey while the flag is on. */
  readonly satisfactionSurveySuppressed: boolean;
  /** ADR-0091 §2: the tags of the ticket by id, in the order they were added. Internal marks: the customer's view never carries them (§6). */
  readonly tagIds: readonly string[];
  /** ADR-0173 §5: the bulletin of Shirase the ticket is linked to, or `null`. Internal: the customer's view never carries it. */
  readonly bulletinId: string | null;
  /**
   * ADR-0116 §8: the product group the ticket entered through and the label of the alias the customer chose, `null` for a ticket that did not enter through a group.
   * Always set, as the wire requires them.
   */
  readonly groupId: string | null;
  readonly aliasLabel: string | null;
  /**
   * ADR-0118 §8, §10: where the ticket was opened and the customer's technical data («Contexto», read-only), `null` without them. Agents only (golden rule 7).
   * `agentView` always sets it; optional so that a view built by hand reads as one without it (the wire sends `null`).
   */
  readonly systemContext?: SystemContext | null;
  /** ADR-0118 §3, §6: every custom field value of the ticket, hidden and archived ones included. `agentView` always sets it; optional for a view built by hand. */
  readonly customFields?: readonly TicketCustomFieldView[];
  /**
   * ADR-0143 §4: the linked files of the ticket that are in no message (the ones given to a `FILE` field after opening, in it or taken out of it, expired ones too),
   * so the panel can name them in the activity. Absent when there are none.
   */
  readonly fieldAttachments?: readonly AttachmentView[];
  /** Present (true) only when the ticket's mailbox is READ_ONLY (decision of 2026-10-12): nothing can be sent to the customer, notes still can. */
  readonly mailboxReadOnly?: true;
  /** Present (true) only when automation rules reached the limit of automatic changes on this ticket (ADR-0085 §4): the panel should review the rules. */
  readonly reviewAutomationRules?: true;
  /** Present (true) only for a specialist who reads the ticket through an escalation of their team (ADR-0055 §6): read-only, and never a reply. */
  readonly escalationAccess?: true;
  /**
   * Present (true) only for an agent of the product who reads the ticket without working it (ADR-0063 §1: outside its owner team, below `SUPERVISOR`, and not reached
   * through an escalation): they change its topic, priority and assignee, and nothing else.
   */
  readonly productAccess?: true;
  /** Present (true) only for the current assignee who works the ticket only as such (ADR-0063 §7), in place of `productAccess`: notes, attachments, transitions, splits. */
  readonly assigneeAccess?: true;
  /**
   * Present (true) only for a VIEWER of the ticket's product (ADR-0121 §5), next to `productAccess` (or `escalationAccess`): they read everything and write nothing,
   * so the panel shows the whole ticket read-only.
   */
  readonly readOnlyAccess?: true;
  /**
   * ADR-0058 §4: the customer clocks read at the instant of the request; absent without clocks or while the product's SLA is off. With the policy they kept
   * (ADR-0060 §8.6), for clocks that know it.
   */
  readonly sla?: TicketSlaDetailView;
  readonly messages: ReadonlyArray<{
    readonly id: string;
    readonly visibility: MessageVisibility;
    /**
     * A contact or an agent by id, a rule of the product by id (ADR-0085 §3: its notes), an integration by its connection's id (ADR-0126 §3: the note of a
     * refused change), or an author imported from another help desk by the name it had there (ADR-0078 §4).
     */
    readonly author: { readonly type: 'CONTACT' | 'AGENT' | 'AUTOMATION' | 'INTEGRATION'; readonly id: string } | { readonly type: 'IMPORTED'; readonly displayName: string };
    /** ADR-0110 §5: the agent who wrote this requester message of an internal request (the author stays the requester contact); absent on every other message. */
    readonly writtenByAgentId?: string;
    /** ADR-0156 §11: the MCP client whose assistant wrote this internal note for the agent (an OAuth client id); absent on every other message (a reply's is in `reply`). Agents only. */
    readonly viaMcpClient?: McpOAuthClientId;
    /**
     * ADR-0125 §1: on a copy an internal request took of a customer who is not this ticket's contact, that customer's name, as their ticket keeps it. Never
     * their address or phone (as ADR-0055 §6 for a specialist); absent on every other message.
     */
    readonly authorName?: string;
    /** ADR-0095 §4: on a copy a move or a split made, what it copies («copiado de ABC-77»); the source message's id, like the ticket's, only for whoever reads it. */
    readonly copiedFrom?: TicketLinkView & { readonly messageId: string | null };
    /** ADR-0035 §5, ADR-0095 §10: on a customer message split into another ticket, that ticket («Dividido a IBU-1043»). */
    readonly splitTo?: TicketLinkView;
    readonly body: string;
    /** ADR-0087 §1: `MARKDOWN` for a body of the subset an agent wrote, `PLAIN` for the rest (shown as text, as before). */
    readonly bodyFormat: MessageBodyFormat;
    readonly createdAt: Date;
    /** The delivery of a reply to the customer, with the signature it leaves with (ADR-0048 §8); `null` for any other message. */
    readonly reply: AgentReplyView | null;
    /** Its files (ADR-0049), with what the scanner said. */
    readonly attachments: readonly AttachmentView[];
    /** What the e-mail channel knows of a customer's e-mail (ADR-0048 §4, §6); `null` for any other message. */
    readonly email: {
      readonly senderAuthenticated: boolean;
      readonly quoteStart: number | null;
      readonly truncated: boolean;
      readonly rejectedAttachments: ReadonlyArray<{ readonly filename: string; readonly size: number; readonly reason: RejectedAttachmentReason }>;
      /** ADR-0073: where the customer's signature starts (folded by the panel), and the `[image: X]` markers with the attachment each stands for. */
      readonly signatureStart: number | null;
      readonly inlineImages: ReadonlyArray<{ readonly start: number; readonly length: number; readonly attachmentId: string }>;
      /** ADR-0167 §1: the messages the body quotes, in its order; absent for most e-mails. PERSONAL DATA, like the body, and never verified. */
      readonly quotedMessages?: readonly QuotedMessageSpan[];
    } | null;
    /** ADR-0108 §4, §5: where the links of a PLAIN body stand (its text, and the address after it the panel hides); empty for most messages (always set here; optional so a view built elsewhere needs none). PERSONAL DATA, like the body. */
    readonly links?: ReadonlyArray<{ readonly start: number; readonly length: number; readonly hiddenStart: number; readonly hiddenLength: number; readonly href: string }>;
    /** ADR-0137 §5: where the data tables of a PLAIN body stand, written in columns; empty for most messages (always set here; optional so a view built elsewhere needs none). PERSONAL DATA, like the body. */
    readonly tables?: ReadonlyArray<{ readonly start: number; readonly length: number }>;
  }>;
}

export interface AgentReplyView {
  readonly status: DeliveryStatus;
  readonly sendAt: Date;
  readonly sentAt: Date | null;
  readonly failureReason: ReplyFailureReason | null;
  readonly signature: string | null;
  /** Since when the reply waits for its channel (no mailbox configured, a disconnected one, ADR-0048 §9); `null` while it does not wait. */
  readonly waitingForChannelSince: Date | null;
  /** Why a reply that FAILED with `BOUNCED` bounced (ADR-0061 §6); `null` for any other. */
  readonly bounceCode: BounceCode | null;
  /** When the last report that the delivery of a SENT reply is delayed arrived (ADR-0061 §4); `null` without one. */
  readonly deliveryDelayedAt: Date | null;
  /** The common reply that holds this reply, by id (ADR-0076 §5: it is undone with the others, never alone); `null` for any other reply. */
  readonly commonReplyId: string | null;
  /** ADR-0145 §8: its e-mail carries, or will carry, the link to complete the missing fields; absent for any other reply. Never the link. */
  readonly requestMissingFields?: true;
  /** ADR-0153 §2: the MCP client whose assistant wrote the reply for the agent (an OAuth client id); absent for any other reply. Agents only: never in the customer's view. */
  readonly viaMcpClient?: McpOAuthClientId;
}

export type TicketView = CustomerTicketView | AgentTicketView;

/** `GetTicket.readWithThread`: the view and the stored messages it was built from, in the same order (the customer's, only their PUBLIC ones). PERSONAL DATA. */
export interface TicketRead {
  readonly view: TicketView;
  readonly thread: readonly Message[];
}

/** A file's row as a message's readers see it (ADR-0049, ADR-0143 §3): the field it is in now, if any. */
function attachmentViewOf(attachment: Attachment): AttachmentView {
  const { id, filename, size, scanStatus, expiredAt, customFieldId } = attachment.toSnapshot();
  return { id, filename, expiredAt, contentType: attachment.contentType, size, scanStatus, ...(customFieldId === undefined ? {} : { customFieldId }) };
}

/** The ones of `files`, of the customer, that the scanner holds back (ADR-0194 §3): never one Tasuke made, one still being copied, or one the retention took. */
function heldFilesOf(files: readonly Attachment[]): HeldFileView[] {
  return files.flatMap((file) => {
    const { id, filename, size, scanStatus, state } = file.toSnapshot();
    if (state !== AttachmentState.LINKED || file.isAvailable || file.isDerived || filename === null) return [];
    return [{ id, filename, size, contentType: file.contentType, state: scanStatus === ScanStatus.PENDING ? ('CHECKING' as const) : ('NOT_ACCEPTED' as const) }];
  });
}

/**
 * Reads a ticket for whoever may see it (policy): the customer who owns it (golden rule 2: only PUBLIC messages, asked for at the
 * query, so the store never hands over an internal note for it) or an agent of the product that sees it. Anybody else, and a
 * ticket that does not exist, get the same "not found". It writes nothing.
 */
export class GetTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly statuses: StatusDirectory,
    private readonly access: TicketAccessPolicy,
    /** The rows of the files of the messages; without it, no message lists a file. */
    private readonly attachments?: AttachmentRepository,
    /** Whether the ticket's mailbox is READ_ONLY (decision of 2026-10-12); without it, no mailbox is. */
    private readonly channelCheck?: CustomerChannelCheck,
    private readonly logger?: AppLogger,
    /** The teams the escalations of a ticket are at (ADR-0055 §6); without it, nobody reads a ticket through an escalation. */
    private readonly escalatedTeams?: EscalatedTeamsReader,
    /** ADR-0058 §4: the SLA badge of the detail, for agents; without it, no view shows one. */
    private readonly sla?: TicketSlaReadout,
    /**
     * ADR-0061 §8: the bounced-address flag of the contact, for agents; ADR-0048 §4: the name of a customer who wrote a message without being the ticket's contact
     * (a person in copy). Without it, no view shows either.
     */
    private readonly contacts?: Pick<ContactDirectory, 'addressBounceOf' | 'snapshotOf'>,
    /** ADR-0085 §4: the automatic-change limit of the ticket, for agents; without it, no view shows one. */
    private readonly automationLimit?: AutomationTicketLimitReader,
    /** ADR-0087 §8: the language of the product, for the label of an image in a customer's view; without it, the default language. */
    private readonly settings?: Pick<ReplySettingsDirectory, 'replySettingsFor'>,
    /** ADR-0035 §5, ADR-0095 §10: the tickets split from a ticket, for «Dividido a» on its messages; without it, no message names one. */
    private readonly splits?: TicketSplitsReader,
    /** ADR-0116 §9: the members of a group, read now, for the tickets its customer reads; without it, only the ones that entered through the group. */
    private readonly groups?: GroupMembers,
    /** ADR-0118 §10: the custom field form of the ticket's product, for the values its customer sees; without it, the customer's view shows none. */
    private readonly forms?: CustomFieldFormDirectory,
    /** ADR-0147: who an internal request is about, for agents; without it, no view says so. */
    private readonly originCustomers?: OriginCustomers,
  ) {}

  async execute(query: GetTicketQuery): Promise<Result<TicketView, TicketNotFoundError>> {
    const read = await this.readWithThread(query);
    return read.isErr() ? Err(read.unwrapErr()) : Ok(read.unwrap().view);
  }

  /**
   * The same read, with the stored messages the view was built from (`TicketRead`), for a caller inside the API that takes their texts from the same read: the
   * stored message is the one source of where a customer's quote and signature start (ADR-0104 §4), which the view shows only for the customer's own e-mails.
   */
  async readWithThread(query: GetTicketQuery): Promise<Result<TicketRead, TicketNotFoundError>> {
    const loaded = await loadTicket(this.tickets, query.ticketId);
    if (loaded.isErr()) return loaded;
    const ticket = loaded.unwrap();
    const viewer = await this.readerOf(await withGroupMembers(this.groups, query.actor), ticket);
    if (viewer.isNone()) return Err(new TicketNotFoundError());
    if (viewer.unwrap() === 'CONTACT') {
      const read = await this.customerView(ticket, query.hostOptions ?? {});
      return read === undefined ? Err(new TicketNotFoundError()) : Ok(read);
    }
    const { view, thread } = await this.agentView(ticket, query.actor);
    const reader = viewer.unwrap();
    // ADR-0063 §7: the current assignee outside the owner team works the ticket; derived from the ticket now, never stored.
    const assignee = reader !== 'AGENT' && this.access.workerOf(query.actor, ticket).isSome();
    // ADR-0121 §5: a VIEWER reads as a product agent (or a specialist) and works nothing of it, not even as its assignee.
    const readOnly = reader !== 'AGENT' && this.access.readsOnly(query.actor, ticket) ? ({ readOnlyAccess: true } as const) : {};
    if (reader === 'SPECIALIST') return Ok({ view: assignee ? { ...view, escalationAccess: true, assigneeAccess: true } : { ...view, escalationAccess: true, ...readOnly }, thread });
    if (reader !== 'PRODUCT_AGENT') return Ok({ view, thread });
    return Ok({ view: assignee ? { ...view, assigneeAccess: true } : { ...view, productAccess: true, ...readOnly }, thread });
  }

  /**
   * Who reads the ticket (`readerOf`): whoever `viewerOf` lets work it; else a member of a team an escalation of the ticket passed through (ADR-0055 §6), asked only
   * then; else any agent with a role in its product (ADR-0063 §1).
   */
  private readerOf(actor: ActorRef, ticket: Ticket): Promise<Option<TicketReader>> {
    return readerOfTicket(this.access, this.escalatedTeams, actor, ticket);
  }

  /** `undefined` for a ticket without the category of a status (in triage): the policy never shows one to a customer, and if it did, it is "not found" (ADR-0043). */
  private async customerView(ticket: Ticket, hostOptions: Readonly<Record<string, readonly HostFieldOption[]>>): Promise<{ view: CustomerTicketView; thread: readonly Message[] } | undefined> {
    const [thread, category] = await Promise.all([this.messages.findCustomerVisibleByTicket(ticket.id), categoryOfTicket(this.statuses, ticket)]);
    const snapshot = ticket.toSnapshot();
    const place = snapshot.state.type === 'DISCARDED' ? (snapshot.state.previous ?? undefined) : snapshot.state.type === 'PRODUCT' ? { statusId: snapshot.state.statusId, statusCategory: category } : undefined;
    if (place === undefined || place.statusCategory === undefined || snapshot.productId === null) return undefined; // no place: discarded from triage, never a customer's view
    // ADR-0053 §7: an escalated ticket reads «En curso» for its customer, by the role of its status.
    const statusCategory = customerStatusCategoryOf(place.statusCategory, place.statusId, await this.statuses.escalationStatusIdsOf(snapshot.productId));
    const rows = await this.rowsOf(thread);
    const fields = await this.customerFieldsOf(ticket.id, snapshot.productId, snapshot.topicId, snapshot.customFields, hostOptions);
    // ADR-0143 §4: a file names its field only when the customer sees that field (visible to them and not hidden for the topic): the id of any other never leaves.
    const seenFields = new Set(fields.customFields.map((value) => value.fieldId));
    const image = thread.some((message) => message.bodyFormat === 'MARKDOWN') ? imageLabelOf(await this.customerLanguageOf(ticket.id, snapshot.productId)) : undefined;
    const view: CustomerTicketView = {
      viewer: 'CONTACT',
      id: ticket.id,
      number: ticket.number,
      createdAt: snapshot.createdAt,
      subject: customerSubjectOf(snapshot),
      statusCategory,
      ...(statusCategory === StatusCategory.SOLVED && snapshot.solvedAt !== null ? { solvedAt: snapshot.solvedAt } : {}),
      ...fields,
      messages: thread.map((message) => {
        const { id, author, createdAt, body, bodyFormat } = message.toSnapshot();
        const files = rows(message);
        const held = author.type === 'CONTACT' ? heldFilesOf(files) : [];
        // ADR-0087 §8: `body` is the plain text (a markdown reply's derived one) for a client that does not draw markdown; a markdown reply also carries its
        // markdown, whose `attachment:<id>` references point at `attachments` (the widget draws it, Phase 8d). Only PUBLIC messages reach this view.
        return {
          id,
          author: author.type === 'CONTACT' ? ('CUSTOMER' as const) : ('SUPPORT' as const),
          body: message.plainTextForCustomer(image),
          bodyFormat,
          ...(bodyFormat === 'MARKDOWN' ? { markdown: body } : {}),
          createdAt,
          // A derived file (ADR-0048 §6) is the agents' only: the customer never even learns it exists.
          attachments: files
            .filter((file) => file.isAvailable && !file.isDerived)
            .map(attachmentViewOf)
            .map(({ customFieldId, ...file }) => (customFieldId !== undefined && seenFields.has(customFieldId) ? { ...file, customFieldId } : file)),
          ...(held.length === 0 ? {} : { heldAttachments: held }),
        };
      }),
    };
    return { view, thread };
  }

  /**
   * ADR-0118 §10: what the customer reads of the ticket's custom fields: the values of active fields visible to them and not hidden for the topic (the rules read the
   * stored values), and those fields, empty ones included, with how they are shown: the ones they may edit. Nothing without the form.
   */
  private async customerFieldsOf(
    ticketId: string,
    productId: string,
    topicId: string | null,
    values: readonly TicketCustomFieldValue[],
    hostOptions: Readonly<Record<string, readonly HostFieldOption[]>>,
  ): Promise<{ customFields: TicketCustomFieldView[]; editableCustomFields: CustomerEditableCustomField[] }> {
    if (this.forms === undefined) return { customFields: [], editableCustomFields: [] };
    const form = await this.forms.formOf({ productId, topicId, values: customFieldValuesAfter(values, {}), hostOptions });
    return { customFields: await this.withFiles(ticketId, customerVisibleCustomFields(values, form), 'CONTACT'), editableCustomFields: customerEditableCustomFields(form) };
  }

  /**
   * ADR-0143 §3, §4, §12: a `FILE` value with its files, read from the attachments in one query for all the fields, in the order of the value. A file that is not
   * of this ticket, not in this field (or not found) is left out: the ids are the ticket's, but a view never trusts them. The customer reads the files they may download
   * (never a derived one) and, apart, the ones the scanner holds back (ADR-0194 §3); an expired one is read as expired, with no name. Without the attachments the value carries no `files`.
   */
  private async withFiles(ticketId: string, values: readonly TicketCustomFieldValue[], reader: 'CONTACT' | 'AGENT'): Promise<TicketCustomFieldView[]> {
    const ids = values.flatMap((value) => (value.type === 'FILE' && Array.isArray(value.value) ? (value.value as readonly string[]) : []));
    if (this.attachments === undefined || ids.length === 0) return [...values];
    const byId = new Map((await this.attachments.findByIds(ids)).map((row) => [row.id, row]));
    const viewOf = (row: Attachment): FieldFileView => {
      const { id, filename, size, scanStatus } = row.toSnapshot();
      return {
        id,
        filename,
        size,
        contentType: row.contentType,
        expired: row.isExpired,
        ...(reader === 'AGENT' && row.isCopying ? { copying: true as const } : {}),
        ...(scanStatus === ScanStatus.UNSCANNABLE && !row.isExpired ? { unscannable: true as const } : {}), // an expired one has nothing left to download
      };
    };
    return values.map((value) => {
      if (value.type !== 'FILE' || !Array.isArray(value.value)) return value;
      const rows = (value.value as readonly string[]).flatMap((id) => {
        const row = byId.get(id);
        return row !== undefined && isFileOfField(row, ticketId, value.fieldId) ? [row] : []; // the same rule as the download: the file is in THIS field
      });
      if (reader === 'AGENT') return { ...value, files: rows.map(viewOf) };
      const held = heldFilesOf(rows);
      return { ...value, files: rows.filter((row) => row.isAvailable && !row.isDerived).map(viewOf), ...(held.length === 0 ? {} : { heldFiles: held }) };
    });
  }

  /** ADR-0143 §4: the linked files of the ticket that are in no message, for the agents' view; none without the attachments. */
  private async fieldAttachmentsOf(ticketId: string): Promise<{ fieldAttachments?: AttachmentView[] }> {
    const rows = this.attachments === undefined ? [] : await this.attachments.findWithoutMessage(ticketId);
    return rows.length === 0 ? {} : { fieldAttachments: rows.map(attachmentViewOf) };
  }

  /** ADR-0087 §8, for the view only, like `readOnly`: the products context failing to answer never takes the ticket down. The default language then, logged with the ticket id. */
  private async customerLanguageOf(ticketId: string, productId: string): Promise<CustomerLanguage> {
    try {
      const found = await this.settings?.replySettingsFor(productId);
      return found?.isSome() === true ? found.unwrap().customerLanguage : DEFAULT_REPLY_SETTINGS.customerLanguage;
    } catch {
      this.logger?.warn('ticket_customer_language_unavailable', { ticketId });
      return DEFAULT_REPLY_SETTINGS.customerLanguage;
    }
  }

  /** The SLA of the agent's detail (ADR-0058 §4) with the policy its clocks kept (ADR-0060 §8.6, §8.8). */
  private async slaOf(productId: string, clocks: TicketSnapshot['sla']): Promise<TicketSlaDetailView | undefined> {
    if (clocks === null || this.sla === undefined) return undefined;
    const sla = (await this.sla.viewerFor([productId]))(productId, clocks);
    if (sla === undefined) return undefined;
    const policy = await this.sla.policyOf(productId, clocks);
    return policy === undefined ? sla : { ...sla, ...policy };
  }

  /**
   * ADR-0095 §5, §10: the tickets this one links to (its origin, the ticket a move opened, the sources of its copies, the tickets split from it), read in one
   * query. Each is named by its number; its id only for whoever reads it (ADR-0017). A ticket that is not found is left out (a ticket is never deleted).
   */
  private async linksOf(
    ticket: TicketSnapshot,
    thread: readonly Message[],
    actor: ActorRef,
  ): Promise<{ readonly link: (ticketId: string) => TicketLinkView | undefined; readonly splitOf: (messageId: string) => string | undefined; readonly contactNameOf: (ticketId: string, contactId: string) => string | undefined }> {
    const splits = this.splits === undefined ? [] : await this.splits.splitsOf(ticket.id);
    const movedTo = ticket.state.type === 'DISCARDED' ? ticket.state.movedToTicketId : undefined;
    const ids = new Set([...(ticket.origin === null ? [] : [ticket.origin.ticketId]), ...(movedTo === undefined ? [] : [movedTo]), ...thread.flatMap((message) => message.copiedFrom?.ticketId ?? []), ...splits.map((split) => split.ticketId)]);
    const others = new Map((ids.size === 0 ? [] : await this.tickets.findByIds([...ids])).map((other) => [other.id, other]));
    const splitByMessage = new Map(splits.map((split) => [split.messageId, split.ticketId]));
    return {
      link: (ticketId) => {
        const other = others.get(ticketId);
        return other === undefined ? undefined : { number: other.number, ticketId: this.access.canRead(actor, other) ? other.id : null };
      },
      splitOf: (messageId) => splitByMessage.get(messageId),
      // ADR-0125 §1: the name a linked ticket keeps for its contact, whoever reads; never the address it keeps with it.
      contactNameOf: (ticketId, contactId) => {
        const other = others.get(ticketId)?.toSnapshot();
        return other === undefined || other.contactId !== contactId ? undefined : other.contact.displayName;
      },
    };
  }

  private async agentView(ticket: Ticket, actor: ActorRef): Promise<{ view: AgentTicketView; thread: readonly Message[] }> {
    const stored = ticket.toSnapshot();
    const withheld = isWithheldFrom(actor, stored); // ADR-0191 §5: then nothing of its person is read, nor what was said
    const [thread, category] = await Promise.all([withheld ? [] : this.messages.findByTicket(ticket.id), categoryOfTicket(this.statuses, ticket)]);
    const snapshot = shownTicket(actor, stored);
    // A discarded ticket is in no workflow (ADR-0024): the agent reads the place it had when it was discarded, and why and when.
    const place = snapshot.state.type === 'PRODUCT' ? { ...snapshot.state, statusCategory: category } : snapshot.state.type === 'DISCARDED' ? (snapshot.state.previous ?? undefined) : undefined;
    if (place === undefined || place.statusCategory === undefined || snapshot.productId === null || snapshot.ownerTeamId === null) {
      throw new Error(`The ticket ${ticket.id} is not a product ticket, which is all an agent can see`); // the policy never lets an agent see one in triage
    }
    const files = await this.agentFilesOf(thread);
    const [customFields, fieldFiles] = await Promise.all([this.withFiles(ticket.id, snapshot.customFields, 'AGENT'), withheld ? {} : this.fieldAttachmentsOf(ticket.id)]);
    const [readOnly, reviewAutomationRules, sla, addressBounce, links, senderNames, customerOf] = await Promise.all([
      this.readOnly(snapshot),
      this.reviewAutomationRulesOf(snapshot.id),
      this.slaOf(snapshot.productId, snapshot.sla),
      withheld ? undefined : this.addressBounceOf(snapshot),
      this.linksOf(snapshot, thread, actor),
      this.senderNamesOf(snapshot, thread),
      withheld ? undefined : this.originCustomers?.viewerFor(actor, [snapshot]),
    ]);
    const originCustomer = customerOf?.(snapshot.id);
    const origin = snapshot.origin === null ? undefined : links.link(snapshot.origin.ticketId);
    const movedTo = snapshot.state.type === 'DISCARDED' && snapshot.state.movedToTicketId !== undefined ? links.link(snapshot.state.movedToTicketId) : undefined;
    const view: AgentTicketView = {
      viewer: 'AGENT',
      id: snapshot.id,
      number: snapshot.number,
      productId: snapshot.productId,
      ownerTeamId: snapshot.ownerTeamId,
      assigneeId: snapshot.assigneeId,
      statusId: place.statusId,
      statusCategory: place.statusCategory,
      workflowVersion: place.workflowVersion,
      priority: snapshot.priority,
      topicId: snapshot.topicId,
      source: snapshot.source,
      ...importedSourceOf(snapshot.importedFrom, snapshot.externalId), // ADR-0078 §5: «Zendesk #12345», only for an imported ticket
      contact: { contactId: snapshot.contactId, displayName: snapshot.contact.displayName, companyId: snapshot.contact.companyId, ...(addressBounce === undefined ? {} : { addressBounce }) },
      ...(originCustomer === undefined ? {} : { originCustomer }),
      createdAt: snapshot.createdAt,
      lastMessageAt: snapshot.lastMessageAt,
      messageCount: snapshot.messageCount,
      subject: snapshot.subject,
      originalSubject: snapshot.originalSubject,
      excerpt: snapshot.excerpt,
      discard: snapshot.state.type === 'DISCARDED' ? { reason: snapshot.state.reason, discardedAt: snapshot.state.discardedAt } : null,
      ...(origin === undefined || snapshot.origin === null ? {} : { origin: { kind: snapshot.origin.kind, ...origin } }),
      ...(movedTo === undefined ? {} : { movedTo }),
      ...(snapshot.erasedAt instanceof Date ? { erasedAt: snapshot.erasedAt } : {}),
      ...frozenMarkOf(actor, snapshot),
      satisfactionSurveySuppressed: snapshot.satisfactionSurveySuppressed,
      tagIds: snapshot.tagIds,
      bulletinId: snapshot.bulletinId,
      groupId: snapshot.groupId,
      aliasLabel: snapshot.aliasLabel,
      systemContext: snapshot.systemContext,
      customFields,
      ...fieldFiles,
      ...(readOnly ? { mailboxReadOnly: true as const } : {}),
      ...(reviewAutomationRules ? { reviewAutomationRules: true as const } : {}),
      ...(sla === undefined ? {} : { sla }),
      messages: thread.map((message: Message) => {
        const { id, visibility, author, body, bodyFormat, createdAt, reply, email, writtenByAgentId, viaMcpClient, copiedFrom, links: marks, tables: tableMarks } = message.toSnapshot();
        const source = copiedFrom === undefined ? undefined : links.link(copiedFrom.ticketId);
        const splitId = links.splitOf(id);
        const splitTo = splitId === undefined ? undefined : links.link(splitId);
        // ADR-0125 §1: a customer of another ticket, copied by an internal request, is named by the name that ticket keeps; ADR-0048 §4: any other customer who is
        // not this ticket's contact (a person in copy) by their own contact's name. This ticket's own contact is named by the ticket.
        const authorName =
          author.type === 'CONTACT' && author.id !== snapshot.contactId ? ((copiedFrom === undefined ? undefined : links.contactNameOf(copiedFrom.ticketId, author.id)) ?? senderNames.get(author.id)) : undefined;
        return {
          id,
          visibility,
          author,
          ...(writtenByAgentId === undefined ? {} : { writtenByAgentId }),
          ...(viaMcpClient === undefined ? {} : { viaMcpClient }), // ADR-0156 §11: a note an assistant wrote; a reply's mark is inside `reply`
          ...(authorName === undefined ? {} : { authorName }),
          ...(source === undefined || copiedFrom === undefined ? {} : { copiedFrom: { ...source, messageId: source.ticketId === null ? null : copiedFrom.messageId } }),
          ...(splitTo === undefined ? {} : { splitTo }),
          body,
          bodyFormat,
          createdAt,
          reply:
            reply === null
              ? null
              : { status: reply.status, sendAt: reply.sendAt, sentAt: reply.sentAt, failureReason: reply.failureReason, signature: reply.signature, waitingForChannelSince: reply.channelWaitSince, bounceCode: reply.bounceCode, deliveryDelayedAt: reply.deliveryDelayedAt, commonReplyId: reply.heldBy?.commonReplyId ?? null, ...(reply.fieldRequestId === undefined ? {} : { requestMissingFields: true as const }), ...(reply.fromAgentEmail === true ? { fromAgentEmail: true as const } : {}), ...(reply.viaMcpClient === undefined ? {} : { viaMcpClient: reply.viaMcpClient }) },
          attachments: files(message),
          email:
            email === undefined || (author.type !== 'CONTACT' && reply?.fromAgentEmail !== true)
              ? null
              : {
                  senderAuthenticated: email.senderAuthenticated,
                  quoteStart: email.quoteStart,
                  truncated: email.truncated,
                  rejectedAttachments: email.rejectedAttachments.map((file) => ({ ...file })),
                  signatureStart: email.signatureStart,
                  inlineImages: email.inlineImages.map((marker) => ({ ...marker })),
                  ...quotedMessagesField(copyQuotedMessages(email.quotedMessages)),
                },
          links: (marks ?? []).map((link) => ({ ...link })),
          tables: (tableMarks ?? []).map((table) => ({ ...table })),
        };
      }),
    };
    return { view, thread };
  }

  /**
   * The contact's bounced-address flag (ADR-0061 §8), for the view only, like `readOnly`: the contacts context failing to answer never takes the ticket down. The
   * flag is then left out (logged with the ticket id); it only warns, and never blocks a reply.
   */
  /**
   * ADR-0048 §4: the name of each customer who wrote a message of the ticket without being its contact (a person in copy whose e-mail joined the thread), read
   * from the contacts context once per contact; never their address (ADR-0055 §6). For the view only, like `addressBounceOf`: the contacts context failing to
   * answer never takes the ticket down; the names are left out, logged with the ticket id.
   */
  private async senderNamesOf(ticket: Pick<TicketSnapshot, 'id' | 'contactId'>, thread: readonly Message[]): Promise<ReadonlyMap<string, string>> {
    const contacts = this.contacts;
    const others = new Set(
      thread.flatMap((message) => {
        const { author } = message.toSnapshot();
        return author.type === 'CONTACT' && author.id !== ticket.contactId ? [author.id] : [];
      }),
    );
    if (contacts === undefined || others.size === 0) return new Map();
    try {
      const found = await Promise.all([...others].map(async (contactId) => [contactId, await contacts.snapshotOf(contactId)] as const));
      return new Map(found.flatMap(([contactId, contact]) => (contact.isSome() ? [[contactId, contact.unwrap().displayName] as const] : [])));
    } catch {
      this.logger?.warn('ticket_message_authors_unavailable', { ticketId: ticket.id });
      return new Map();
    }
  }

  private async addressBounceOf(ticket: Pick<TicketSnapshot, 'id' | 'contactId'>): Promise<ContactAddressBounce | undefined> {
    if (this.contacts === undefined) return undefined;
    try {
      const bounce = await this.contacts.addressBounceOf(ticket.contactId);
      return bounce.isSome() ? bounce.unwrap() : undefined;
    } catch {
      this.logger?.warn('ticket_contact_bounce_unavailable', { ticketId: ticket.id });
      return undefined;
    }
  }

  /**
   * Whether the ticket's mailbox is READ_ONLY, for the view only: the e-mail context failing to answer never takes the ticket down. The flag is then left
   * out (logged with the ticket id); the refusal itself stays in `ReplyToCustomer`, which asks again and fails closed.
   */
  private async readOnly(ticket: ChannelTicket): Promise<boolean> {
    if (this.channelCheck === undefined) return false;
    try {
      return await this.channelCheck.isReadOnly(ticket);
    } catch {
      this.logger?.warn('ticket_mailbox_mode_unavailable', { ticketId: ticket.id });
      return false;
    }
  }

  /** ADR-0085 §4: the tally failing to answer never takes the ticket down; the flag is left out and logged. */
  private async reviewAutomationRulesOf(ticketId: string): Promise<boolean> {
    if (this.automationLimit === undefined) return false;
    try {
      return await this.automationLimit.limitReached(ticketId);
    } catch {
      this.logger?.warn('ticket_automation_limit_unavailable', { ticketId });
      return false;
    }
  }

  /** What an agent reads of the files of each message: every one, with what the scanner said. */
  private async agentFilesOf(thread: readonly Message[]): Promise<(message: Message) => AttachmentView[]> {
    const rows = await this.rowsOf(thread);
    return (message) =>
      rows(message).map((row) => ({ ...attachmentViewOf(row), ...(row.isDerived ? { derived: true } : {}), ...(row.isCopying ? { copying: true as const } : {}) }));
  }

  /** The files of the messages of `thread` (one query for all), each message's in the order it was given, whatever the scanner said of them. */
  private async rowsOf(thread: readonly Message[]): Promise<(message: Message) => Attachment[]> {
    const withFiles = thread.filter((message) => message.attachmentIds.length > 0);
    const rows = this.attachments === undefined || withFiles.length === 0 ? [] : await this.attachments.findByMessages(withFiles.map((message) => message.id));
    const byId = new Map(rows.map((row) => [row.id, row]));
    return (message) =>
      message.attachmentIds.flatMap((id) => {
        const row = byId.get(id);
        // A file belongs to the message it is linked to. An undone reply lets go of its ids (ADR-0087), but one undone before that is stored with them, and they
        // may now go with another message: there is no migration of those, so this stays.
        return row === undefined || row.toSnapshot().messageId !== message.id ? [] : [row];
      });
  }
}
