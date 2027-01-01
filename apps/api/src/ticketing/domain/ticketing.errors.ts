import { DomainError } from '../../shared/kernel/domain-error.js';
import type { MarkdownBodyRejection } from '../../shared/kernel/message-body.js';

// Messages name fields and ids only: never a message body, a name, an address or an external id (golden rule 7).

/** A field of a ticket that the model refuses. Only its name travels: the value may be personal data. */
export type TicketField =
  | 'number' | 'productId' | 'ownerTeamId' | 'statusId' | 'workflowVersion' | 'priority' | 'topicId' | 'source' | 'externalId' | 'contactId' | 'contact' | 'assigneeId' | 'messageId' | 'statusCategory' | 'reason' | 'origin' | 'subject' | 'companyId' | 'includeOtherOpenTickets'
  | 'importedFrom' | 'createdAt' | 'statusChangedAt' | 'lastMessageAt' | 'messageCount' | 'ticketIds' | 'mainTicketId' | 'tagIds' | 'movedToTicketId'
  | 'groupId' | 'aliasId' | 'aliasLabel' | 'migrationId' | 'bulletinId';

export class InvalidTicketDataError extends DomainError {
  readonly code = 'INVALID_TICKET_DATA';
  constructor(readonly field: TicketField) {
    super(`Invalid ticket data: ${field}`, { problemField: { field } });
  }
}

/**
 * One ticket per product, source and external id (docs/04: intake is idempotent), one follow-up per ticket and one split per message (ADR-0035).
 * Raised by the repository, whose unique indexes are the only race-free check; the message never carries the external id (it is whatever the sender chose).
 */
export class TicketAlreadyExistsError extends DomainError {
  readonly code = 'TICKET_ALREADY_EXISTS';
  constructor(readonly reason: 'EXTERNAL_ID' | 'FOLLOW_UP' | 'SPLIT' | 'MOVE') {
    super(
      reason === 'EXTERNAL_ID'
        ? 'A ticket already exists for that external id'
        : reason === 'FOLLOW_UP'
          ? 'A follow-up ticket already exists for that ticket'
          : reason === 'SPLIT'
            ? 'A ticket already exists for that message'
            : 'The ticket was already moved to another product',
    );
  }
}

export class InvalidMessageDataError extends DomainError {
  readonly code = 'INVALID_MESSAGE_DATA';
  /** Only the name of the field: the body is whatever a person typed. */
  constructor(readonly field: 'body' | 'ticketId' | 'productId' | 'authorId' | 'messageId' | 'sendAt' | 'attachmentIds' | 'email' | 'visibility' | 'author' | 'createdAt' | 'externalId' | 'knownMessageIds' | 'writtenByAgentId' | 'copiedFrom') {
    super(`Invalid message data: ${field}`, { problemField: { field } });
  }
}

/**
 * ADR-0087 §1, §2: a MARKDOWN body outside the closed subset, or one that references a file it does not carry, or shows inline a file that is no raster image
 * a browser draws. Only the field and the rule it broke, a fixed code: never a piece of the body.
 */
export class InvalidMessageMarkdownError extends DomainError {
  readonly code = 'INVALID_MESSAGE_MARKDOWN';
  constructor(readonly reason: MarkdownBodyRejection | 'ATTACHMENT_NOT_INLINE_IMAGE') {
    super(`The body is outside the markdown subset: ${reason}`, { problemField: { field: 'body', reason } });
  }
}

/**
 * "Not found" is also what an actor that may not see the ticket is told, so that nobody learns which tickets exist. The message
 * does not repeat the id: the id in a path is text the caller typed (anything up to a bound), so it can be an address or a name.
 */
export class TicketNotFoundError extends DomainError {
  readonly code = 'TICKET_NOT_FOUND';
  constructor() {
    super('Ticket not found');
  }
}

/** Who may open a ticket: a customer of the product, or its backend with a key that holds `tickets:create`. */
export class OpenTicketNotAllowedError extends DomainError {
  readonly code = 'OPEN_TICKET_NOT_ALLOWED';
  constructor() {
    super('This actor cannot open tickets');
  }
}

/** A customer message is written by the customer who owns the ticket: an agent that sees the ticket gets this one, not "not found". */
export class MessageNotAllowedError extends DomainError {
  readonly code = 'MESSAGE_NOT_ALLOWED';
  constructor() {
    super('This actor cannot write a customer message on this ticket');
  }
}

/** An internal note is written by an agent that sees the ticket: the customer who owns it gets this one, not "not found". */
export class NoteNotAllowedError extends DomainError {
  readonly code = 'NOTE_NOT_ALLOWED';
  constructor() {
    super('This actor cannot add an internal note to this ticket');
  }
}

/** Members of the owner team take a ticket; assigning another agent, or taking it from one, needs SUPERVISOR (docs/04). */
export class AssignmentNotAllowedError extends DomainError {
  readonly code = 'ASSIGNMENT_NOT_ALLOWED';
  constructor() {
    super('This actor cannot assign this ticket to that agent');
  }
}

/** The assignee of a ticket is an active agent with a role in its product (ADR-0063 §3, replacing the owner-team rule of ADR-0025). */
export class AssigneeNotInProductError extends DomainError {
  readonly code = 'ASSIGNEE_NOT_IN_PRODUCT';
  constructor() {
    super('The agent is not an active agent of the product of the ticket');
  }
}

/**
 * The workflow version a ticket runs on has no way from its status to that one (`NOT_IN_WORKFLOW`: not an edge, or no edge out of the
 * status it is in), or the target was archived after the version was published (`STATUS_ARCHIVED`, ADR-0027). The message names no
 * status: the one asked for is whatever the caller typed.
 */
export class InvalidTransitionError extends DomainError {
  readonly code = 'INVALID_TRANSITION';
  constructor(readonly reason: 'NOT_IN_WORKFLOW' | 'STATUS_ARCHIVED') {
    super(`The ticket cannot move to that status: ${reason}`);
  }
}

/**
 * The conditions of the transition (a minimum role, only the assignee, members of some teams; ADR-0017) do not hold for this actor.
 * It says nothing of which one failed or of who does hold them: that would tell an agent who is in a team, or who is assigned.
 */
export class TransitionNotAllowedError extends DomainError {
  readonly code = 'TRANSITION_NOT_ALLOWED';
  constructor() {
    super('This actor cannot make that transition on this ticket');
  }
}

/**
 * A validator of the transition refuses it (golden rule 6: a ticket with open escalations does not move to SOLVED). The problem names the
 * refused target (`statusId`) and the validator as its `reason`, so clients pick their message from it, never from `detail` (ADR-0064 §4).
 */
export class TransitionValidationFailedError extends DomainError {
  readonly code = 'TRANSITION_VALIDATION_FAILED';
  constructor(readonly validator: 'NO_OPEN_ESCALATIONS') {
    super(`The transition was refused by its validator: ${validator}`, { problemField: { field: 'statusId', reason: validator } });
  }
}

/**
 * The ticket cannot be discarded (ADR-0024): it is not in a status of category NEW (`NOT_NEW`), somebody already answered it in public
 * (`HAS_PUBLIC_REPLY`, in any delivery state, cancelled ones included), it is already discarded, or it is in triage, whose branch of the
 * ADR belongs to the triage team and is not built yet (`PENDING_TRIAGE`). Nor is one that nobody may use (`FROZEN`, ADR-0191 §5).
 */
export class TicketNotDiscardableError extends DomainError {
  readonly code = 'TICKET_NOT_DISCARDABLE';
  constructor(readonly reason: 'NOT_NEW' | 'HAS_PUBLIC_REPLY' | 'ALREADY_DISCARDED' | 'PENDING_TRIAGE' | 'FROZEN') {
    super(`The ticket cannot be discarded: ${reason}`, { problemField: { reason } });
  }
}

/**
 * ADR-0095 §2: a ticket moves to another product only while it is open work, in a status of category NEW, OPEN, WAITING_CUSTOMER or ON_HOLD. A ticket in triage
 * is classified into the right product instead (`PENDING_TRIAGE`), a discarded one is out of the work (`DISCARDED`, a moved one too) and a SOLVED or CLOSED one
 * is a finished case (`SOLVED`, `CLOSED`). The use case adds what the ticket alone does not know: the destination is its own product (`SAME_PRODUCT`), it has an
 * open escalation as origin or linked (`OPEN_ESCALATIONS`, ADR-0066), a public reply is still on its way (`REPLY_PENDING`: SCHEDULED or SENDING, or a common
 * reply in preparation, ADR-0076 §4), or it is an e-mail ticket and the destination has no connected mailbox (`DESTINATION_HAS_NO_MAILBOX`). One that nobody may use stays
 * where it is (`FROZEN`, ADR-0191 §5). A fixed code, never a value.
 */
export type TicketNotMovableReason = 'PENDING_TRIAGE' | 'DISCARDED' | 'SOLVED' | 'CLOSED' | 'SAME_PRODUCT' | 'OPEN_ESCALATIONS' | 'REPLY_PENDING' | 'DESTINATION_HAS_NO_MAILBOX' | 'FROZEN';

export class TicketNotMovableError extends DomainError {
  readonly code = 'TICKET_NOT_MOVABLE';
  constructor(readonly reason: TicketNotMovableReason) {
    super(`The ticket cannot be moved to another product: ${reason}`, { problemField: { reason } }); // ADR-0095 §9: the Problem names the reason
  }
}

/**
 * ADR-0095 §2: only a member of the help desk that owns the ticket, with at least AGENT in its product, moves it to another product (the ones who reply and
 * discard). Whoever sees the ticket without being one (a SUPERVISOR or PRODUCT_ADMIN outside the team, the customer) is refused; whoever does not see it is told it does not exist.
 */
export class TicketMoveNotAllowedError extends DomainError {
  readonly code = 'TICKET_MOVE_NOT_ALLOWED';
  constructor() {
    super('Only the help desk that owns the ticket may move it to another product');
  }
}

/**
 * ADR-0116 §13: a ticket that entered through a product group is moved, or split into another product, only to a product that is a member of THAT group now.
 * Neither the group nor the destination is named: a product that left the group, or is in another group of the origin's product, is refused alike.
 */
export class ProductNotInTicketGroupError extends DomainError {
  readonly code = 'PRODUCT_NOT_IN_TICKET_GROUP';
  constructor() {
    super('The ticket entered through a product group and may only go to a product of that group');
  }
}

/** An agent splits a ticket they may add an internal note to (ADR-0035 section 5): the customer who owns it knows it exists, so they are refused instead of told "not found". */
export class SplitNotAllowedError extends DomainError {
  readonly code = 'SPLIT_NOT_ALLOWED';
  constructor() {
    super('This actor cannot split this ticket');
  }
}

/** The message a split names is not a message of that ticket. The message never repeats the id: it is whatever the caller typed. */
export class MessageNotFoundError extends DomainError {
  readonly code = 'MESSAGE_NOT_FOUND';
  constructor() {
    super('Message not found');
  }
}

/** Only a PUBLIC message the customer wrote is split into a ticket (ADR-0035 section 5): not an internal note (golden rule 2), not what an agent said. */
export class MessageNotSplittableError extends DomainError {
  readonly code = 'MESSAGE_NOT_SPLITTABLE';
  constructor(readonly reason: 'NOT_PUBLIC' | 'NOT_FROM_CUSTOMER') {
    super(`The message cannot be split into a ticket: ${reason}`);
  }
}

/**
 * What a customer who writes on a conversation that cannot take messages is told (ADR-0035 section 3): the ticket was DISCARDED, or the follow-up chain of
 * a CLOSED ticket ends in a discarded one. The message is NOT stored (the customer still has the text, and the widget offers a new conversation) and nothing
 * here says why or even that it was discarded: confirming a discard to the sender of spam is what ADR-0024 avoids. Fixed words, no id, no reason, no date.
 * The one exception is a ticket moved to another product (ADR-0095 section 7): the Problem names the reason `MOVED`, a fixed code, so the widget can say the
 * case went to another support team; never the ticket it became, its number or its product.
 */
export class ConversationClosedError extends DomainError {
  readonly code = 'CONVERSATION_CLOSED';
  constructor(reason?: 'MOVED') {
    super('This conversation can no longer receive messages', reason === undefined ? undefined : { problemField: { reason } });
  }
}

/**
 * Only a SOLVED ticket is reopened by a customer message (ADR-0035). The use case reads the category of the status to decide, so this is the
 * ticket refusing a call that disagrees with what it stores: a bug of ours, never something the customer did.
 */
export class TicketNotReopenableError extends DomainError {
  readonly code = 'TICKET_NOT_REOPENABLE';
  constructor(readonly reason: 'NOT_SOLVED') {
    super(`The ticket cannot be reopened: ${reason}`);
  }
}

/**
 * Only a discarded ticket is restored (`NOT_DISCARDED`), and only within 30 days of the discard (`WINDOW_EXPIRED`, ADR-0024). A ticket moved to another product
 * never is (`MOVED`, ADR-0095 §3): its case lives on in the ticket it became, and there are never two live tickets for one case. Nor is one whose person was erased
 * (`ERASED`, ADR-0191 §4): it has nothing left to attend. One that nobody may use (`FROZEN`, §5) is restored once it is not frozen any more, if there is time.
 */
export class TicketNotRestorableError extends DomainError {
  readonly code = 'TICKET_NOT_RESTORABLE';
  constructor(readonly reason: 'NOT_DISCARDED' | 'WINDOW_EXPIRED' | 'DISCARDED_FROM_TRIAGE' | 'MOVED' | 'ERASED' | 'FROZEN') {
    super(`The ticket cannot be restored: ${reason}`, { problemField: { reason } });
  }
}

/**
 * Who discards and restores a product ticket (ADR-0024, ADR-0025): the members of its owner team, with at least AGENT in the product.
 * The ones who see the ticket (a SUPERVISOR outside the team, the customer) know it exists, so they are refused instead of told "not found".
 */
/**
 * Who rewrites the subject of a ticket (ADR-0039): the members of its owner team, with at least AGENT in the product, as for discarding it. The ones who see the ticket (a
 * SUPERVISOR outside the team, the customer) know it exists, so they are refused instead of told "not found".
 */
export class SubjectChangeNotAllowedError extends DomainError {
  readonly code = 'SUBJECT_CHANGE_NOT_ALLOWED';
  constructor() {
    super('This actor cannot change the subject of this ticket');
  }
}

/** ADR-0086 §4: who marks a ticket without a satisfaction survey — the members of its owner team, as for discarding it. */
export class SatisfactionSurveySuppressNotAllowedError extends DomainError {
  readonly code = 'SATISFACTION_SURVEY_SUPPRESS_NOT_ALLOWED';
  constructor() {
    super('This actor cannot change the satisfaction survey suppression of this ticket');
  }
}

/**
 * Who sets the priority of a ticket (A7): the members of its owner team, with at least AGENT in the product, as for discarding it and rewriting its subject. The ones who see
 * the ticket (a SUPERVISOR outside the team, the customer) know it exists, so they are refused instead of told "not found".
 */
export class PriorityChangeNotAllowedError extends DomainError {
  readonly code = 'PRIORITY_CHANGE_NOT_ALLOWED';
  constructor() {
    super('This actor cannot change the priority of this ticket');
  }
}

/**
 * Who changes the topic of a ticket (ADR-0042, docs/04 `ChangeTicketTopic`): the members of its owner team, with at least AGENT in the product, as for its priority. The ones who
 * see the ticket and may not (a SUPERVISOR outside the team, the customer) get this; whoever does not see it is told it does not exist.
 */
export class TopicChangeNotAllowedError extends DomainError {
  readonly code = 'TOPIC_CHANGE_NOT_ALLOWED';
  constructor() {
    super('This actor cannot change the topic of this ticket');
  }
}

/**
 * Who links the customer of a ticket to a company from the ticket (ADR-0041): the PRODUCT_ADMIN of the ticket's product, the same agent who may link a contact in the contacts API
 * (ADR-0032). The ones who see the ticket (an agent of the owner team, a supervisor, the customer) know it exists, so they are refused instead of told "not found".
 */
export class CustomerCompanyLinkNotAllowedError extends DomainError {
  readonly code = 'CUSTOMER_COMPANY_LINK_NOT_ALLOWED';
  constructor() {
    super('This actor cannot link the customer of this ticket to a company');
  }
}

/** The company the customer would be linked to does not exist. The same `code` as the contacts API answers for it, so a client has one case to handle. */
export class LinkedCompanyNotFoundError extends DomainError {
  readonly code = 'COMPANY_NOT_FOUND';
  constructor() {
    super('The company does not exist');
  }
}

export class TicketDiscardNotAllowedError extends DomainError {
  readonly code = 'TICKET_DISCARD_NOT_ALLOWED';
  constructor() {
    super('This actor cannot discard or restore this ticket');
  }
}

/** What an agent asked of the ticket list that cannot be answered: a field that is not what it says (a filter, the size of a page, the cursor). The message names the field only. */
export class InvalidTicketQueryError extends DomainError {
  readonly code = 'INVALID_TICKET_QUERY';
  constructor(readonly field: 'limit' | 'cursor' | 'productId' | 'ownerTeamId' | 'statusCategory' | 'statusId' | 'statusIds' | 'assignee' | 'sort' | 'direction' | 'sortCustomFieldId' | 'number' | 'zendeskNumber' | 'priority' | 'source' | 'topicId' | 'topicScope' | 'companyId' | 'contactId' | 'tagId' | 'companyTagId' | 'bulletinId' | 'customField' | 'customFieldColumn' | 'createdFrom' | 'createdTo' | 'solvedFrom' | 'solvedTo') {
    super(`Invalid ticket query: ${field}`, { problemField: { field } });
  }
}

/**
 * ADR-0118 §10, Q9: a filter by custom field value is within ONE product: the field ids and their types are of that product's catalog, so without `productId` there
 * is no catalog to check the clauses against, and the query is refused rather than answered empty. It names `productId`, the parameter to add.
 */
export class CustomFieldFilterNeedsProductError extends DomainError {
  readonly code = 'CUSTOM_FIELD_FILTER_NEEDS_PRODUCT';
  constructor() {
    super('A custom field filter needs a product', { problemField: { field: 'productId' } });
  }
}

/**
 * ADR-0082 §5: a search text shorter than 3 or longer than 200 characters (code points of its NFC form once trimmed). It names the field `q` and never repeats the text,
 * which is personal data (§7): the message is static.
 */
export class InvalidSearchTextError extends DomainError {
  readonly code = 'INVALID_SEARCH_TEXT';
  constructor() {
    super('A search text has from 3 to 200 characters', { problemField: { field: 'q' } });
  }
}

/**
 * ADR-0082 §2: the organization chose Atlas Search on a MongoDB that has none (Community). The panel shows the option disabled with this reason, so this is a
 * request the panel would not make. The message is static.
 */
export class SearchEngineUnavailableError extends DomainError {
  readonly code = 'SEARCH_ENGINE_UNAVAILABLE';
  constructor() {
    super('This MongoDB server has no Atlas Search');
  }
}

/** A list of tickets is for agents (docs/04 "Consultas"): a customer, a service and the system are refused. */
export class TicketListNotAllowedError extends DomainError {
  readonly code = 'TICKET_LIST_NOT_ALLOWED';
  constructor() {
    super('This actor cannot list tickets');
  }
}

/** A product takes tickets once it is active and has its level-1 team (ADR-0020, ADR-0025). */
/**
 * Who changes the tags of a ticket (ADR-0091 §2): every agent with a role in its product, the same who change its topic and priority (ADR-0063 §2). The ones who see the ticket and
 * may not (the customer) get this; whoever does not see it is told it does not exist.
 */
export class TagChangeNotAllowedError extends DomainError {
  readonly code = 'TAG_CHANGE_NOT_ALLOWED';
  constructor() {
    super('This actor cannot change the tags of this ticket');
  }
}

/** A tag added to a ticket is an ACTIVE tag of the ticket's product (ADR-0091 §2): an archived one, another product's and an unknown one are not. Never names the tag. */
export class TagNotAvailableError extends DomainError {
  readonly code = 'TAG_NOT_AVAILABLE';
  constructor() {
    super('The tag does not exist in this product or is archived');
  }
}

/** A ticket keeps at most `MAX_TAGS_PER_TICKET` tags (ADR-0091 §2): a change that would leave it with more is refused whole. */
export class TicketTagLimitReachedError extends DomainError {
  readonly code = 'TICKET_TAG_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`A ticket keeps at most ${limit} tags`);
  }
}

/**
 * ADR-0141 §6: the copy of a ticket's e-mail conversation holds at most `limit` addresses (ADR-0048 §4). An agent that would pass it is told, never cut short: only a
 * customer's e-mail keeps its first addresses silently.
 */
export class ParticipantLimitReachedError extends DomainError {
  readonly code = 'PARTICIPANT_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`The copy of a ticket holds at most ${limit} addresses`);
  }
}

/** ADR-0141 §2: who changes the copy of a ticket is who replies to its customer (golden rule 1): the members of its owner help desk team. Whoever does not see the ticket is told it does not exist. */
export class ParticipantChangeNotAllowedError extends DomainError {
  readonly code = 'PARTICIPANT_CHANGE_NOT_ALLOWED';
  constructor() {
    super('This actor cannot change who is in copy on this ticket');
  }
}

/** ADR-0141 §1: only a ticket that has an e-mail conversation (also an imported one) has a copy; a widget or API ticket has none. */
export class TicketHasNoEmailConversationError extends DomainError {
  readonly code = 'TICKET_HAS_NO_EMAIL_CONVERSATION';
  constructor() {
    super('This ticket is not an e-mail ticket: it has no copy to change');
  }
}

/** ADR-0141 §6: a value that is not an e-mail address. Never echoes it: it is personal data (golden rule 7). */
export class InvalidParticipantAddressError extends DomainError {
  readonly code = 'INVALID_PARTICIPANT_ADDRESS';
  constructor() {
    super('A participant must be a valid e-mail address');
  }
}

/** ADR-0141 §6: the ticket's contact is the «To» of every reply, never somebody in copy. Never echoes the address. */
export class ParticipantIsContactError extends DomainError {
  readonly code = 'PARTICIPANT_IS_CONTACT';
  constructor() {
    super('The contact of the ticket is already the recipient of every reply: it cannot be added to the copy');
  }
}

/** ADR-0141 §6: a support mailbox of the organization in copy would send the reply back in as a new message. Never echoes the address. */
export class ParticipantIsSupportMailboxError extends DomainError {
  readonly code = 'PARTICIPANT_IS_SUPPORT_MAILBOX';
  constructor() {
    super('A support mailbox of the organization cannot be added to the copy: the reply would come back as a new message');
  }
}

export class ProductNotAcceptingTicketsError extends DomainError {
  readonly code = 'PRODUCT_NOT_ACCEPTING_TICKETS';
  constructor() {
    super('The product does not take tickets'); // ADR-0095 §9: a move names the destination it typed, and no error repeats a value of the request
  }
}

/**
 * ADR-0116 §9: the alias a ticket is opened through is one the customer's group offers now. Another group's, a removed or unknown one, one not offered (its product
 * inactive, its topic archived, §10), and any alias sent through a product's widget or with an API key, which offer none. 422; the detail never names the alias.
 */
export class AliasNotAvailableError extends DomainError {
  readonly code = 'ALIAS_NOT_AVAILABLE';
  constructor() {
    super('The alias is not offered by this widget');
  }
}

/** A topic of a ticket is an ACTIVE topic of its product (ADR-0020, ADR-0027). */
export class TopicNotAvailableError extends DomainError {
  readonly code = 'TOPIC_NOT_AVAILABLE';
  constructor() {
    super('The topic does not exist in this product or is archived');
  }
}

/** The contact the request names could not be settled because a concurrent request kept winning: nothing was written, retrying may succeed. */
export class RequesterConflictError extends DomainError {
  readonly code = 'REQUESTER_CONFLICT';
  constructor() {
    super('The requester could not be settled because of a concurrent request');
  }
}

/**
 * The state the ticket is in does not allow the change: a CLOSED ticket is immutable (docs/03; a customer who writes to one
 * will get a follow-up ticket, which is not built yet), a DISCARDED one takes no replies, transitions or escalations
 * (ADR-0024), a ticket in triage has no owner team to assign anybody from, and one whose person was erased keeps only its figures (`ERASED`, ADR-0191 §4). Nobody
 * acts on one whose person asked that their data are not used (`FROZEN`, §5), until they are.
 */
export class TicketNotModifiableError extends DomainError {
  readonly code = 'TICKET_NOT_MODIFIABLE';
  constructor(readonly reason: 'CLOSED' | 'DISCARDED' | 'PENDING_TRIAGE' | 'ERASED' | 'FROZEN') {
    super(`The ticket cannot be changed: ${reason}`);
  }
}

/**
 * Golden rule 1: replying to the customer is for the members of the ticket's OWNER help desk team (ADR-0025), whatever their role. Somebody who sees the
 * ticket and is not one of them (a SUPERVISOR of another team, the customer) gets this one; whoever does not see it is told "not found".
 */
export class ReplyNotAllowedError extends DomainError {
  readonly code = 'REPLY_NOT_ALLOWED';
  constructor() {
    super('The actor cannot reply to the customer on this ticket');
  }
}

/** Only the author of a reply undoes it (ADR-0008). */
export class ReplyCancelNotAllowedError extends DomainError {
  readonly code = 'REPLY_CANCEL_NOT_ALLOWED';
  constructor() {
    super('Only the author of a reply can cancel its delivery');
  }
}

/**
 * ADR-0076 §5: a reply that a common reply holds is undone with the others, from the common reply (one «Deshacer» for every ticket); there is no undo of one
 * ticket's reply in v1.
 */
export class ReplyInCommonReplyError extends DomainError {
  readonly code = 'REPLY_IN_COMMON_REPLY';
  constructor() {
    super('This reply belongs to a common reply, which is undone as a whole');
  }
}

/** Only the author of a reply ends its undo window early ("Enviar ahora", ADR-0008), as only the author undoes it. */
export class ReplySendNowNotAllowedError extends DomainError {
  readonly code = 'REPLY_SEND_NOW_NOT_ALLOWED';
  constructor() {
    super('Only the author of a reply can send it now');
  }
}

/**
 * The delivery state of the reply does not allow the move (ADR-0008, ADR-0048 §9): a reply is cancelled only while SCHEDULED, resent only when FAILED, and
 * a message that is not a reply has no delivery. `status` is the state it is in, `undefined` for a message that is not a reply.
 */
export class ReplyDeliveryStateError extends DomainError {
  readonly code = 'REPLY_DELIVERY_STATE_CONFLICT';
  constructor(readonly status: string | undefined) {
    super(status === undefined ? 'The message is not a reply to the customer' : `The reply is ${status}`);
  }
}

/** A product without its reply settings (it does not exist, or is not ready): no reply can be scheduled in it. */
/**
 * The ticket's mail comes through a READ_ONLY («shadow») mailbox (decision of 2026-10-12): Tasuke reads it next to another help desk and never writes to the
 * customer from it. Internal notes still work; switching the mailbox to ACTIVE allows replies from then on.
 */
export class MailboxReadOnlyError extends DomainError {
  readonly code = 'MAILBOX_READ_ONLY';
  constructor() {
    super('The mailbox of this ticket is read-only: nothing is sent to the customer');
  }
}

/**
 * ADR-0058 §3 (D11): the mark «Esperar respuesta del cliente» on a reply only means something while the ticket has open escalations (elsewhere the delivered
 * reply moves the ticket to WAITING_CUSTOMER, which pauses its SLA). On a ticket without one it is refused, never dropped silently: the agent asked for a
 * pause that would not happen. 409, like the other refusals that depend on the state of the ticket.
 */
export class ReplyMarkNotApplicableError extends DomainError {
  readonly code = 'REPLY_MARK_NOT_APPLICABLE';
  constructor() {
    super('The ticket has no open escalation: a reply cannot be marked to wait for the customer');
  }
}

/**
 * ADR-0145 §8: a reply that asks for the missing fields carries a link, and this installation has no sealing key to sign one with. Refused when it is written, never sent
 * without it: its text speaks of a link. 409, like the other refusals of a mark.
 */
export class FieldRequestLinkUnavailableError extends DomainError {
  readonly code = 'FIELD_REQUEST_LINK_UNAVAILABLE';
  constructor() {
    super('This installation cannot sign the link to complete the missing fields');
  }
}

export class ReplySettingsUnavailableError extends DomainError {
  readonly code = 'REPLY_SETTINGS_UNAVAILABLE';
  constructor() {
    super('The product of the ticket cannot take replies');
  }
}

/**
 * A delivery of the reply is still pending or running (its scheduler task holds the reply), so another one is not scheduled: a reply is never sent twice
 * (ADR-0048 §9). Try again once it is over.
 */
export class ReplyDeliveryInProgressError extends DomainError {
  readonly code = 'REPLY_DELIVERY_IN_PROGRESS';
  constructor() {
    super('A delivery of the reply is still in progress');
  }
}

// Attachments (ADR-0049). Messages say what was refused, never the file's name (golden rule 7).

// The errors of a stored file are shared with the files of quick replies (ADR-0080 §7): one class, one code, one row of the Problem Details table.
export {
  AttachmentExpiredError,
  AttachmentNotAvailableError,
  AttachmentNotFoundError,
  AttachmentScanUnavailableError,
  AttachmentTooLargeError,
  AttachmentTypeNotAllowedError,
  InvalidAttachmentError,
  TooManyAttachmentsError,
} from '../../shared/kernel/attachment-file.js';

/** Uploading is for whoever may write a message of the agents on the ticket: a customer who sees it is refused instead of told it does not exist. */
export class AttachmentUploadNotAllowedError extends DomainError {
  readonly code = 'ATTACHMENT_UPLOAD_NOT_ALLOWED';
  constructor() {
    super('This actor cannot upload attachments to this ticket');
  }
}

/**
 * ADR-0111 §3: the configured antivirus found something in a customer's upload. Its bytes are never kept, and the answer says nothing more (no name, no
 * verdict).
 */
export class AttachmentRejectedError extends DomainError {
  readonly code = 'ATTACHMENT_REJECTED';
  constructor() {
    super('The attachment was refused');
  }
}

/** ADR-0162 §4: the files other customers are uploading take the memory the API has for them, and none was freed in time. Nothing was read; it may be retried. */
export class AttachmentUploadsBusyError extends DomainError {
  readonly code = 'ATTACHMENT_UPLOADS_BUSY';
  constructor() {
    super('Too many attachments are being uploaded');
  }
}

/**
 * ADR-0034 §1, ADR-0048 §4: a message of the organization already has this `Message-ID` (the same e-mail polled twice, or delivered to two mailboxes). The
 * intake answers it as a replay: nothing more is written.
 */
export class EmailAlreadyReceivedError extends DomainError {
  readonly code = 'EMAIL_ALREADY_RECEIVED';
  constructor() {
    super('A message with this Message-ID was received already');
  }
}

/**
 * Why two tickets cannot be related (ADR-0076 §1): the same ticket twice, tickets of another product or help desk, or a ticket in triage, discarded, frozen or
 * CLOSED (a SOLVED one can be related). A closed set.
 */
export type TicketNotRelatableReason = 'SAME_TICKET' | 'OTHER_PRODUCT' | 'PENDING_TRIAGE' | 'DISCARDED' | 'FROZEN' | 'CLOSED';

/** ADR-0076 §1: the two tickets cannot be related. Names the field and the reason, never a value. */
export class TicketNotRelatableError extends DomainError {
  readonly code = 'TICKET_NOT_RELATABLE';
  constructor(readonly reason: TicketNotRelatableReason) {
    super(`The tickets cannot be related: ${reason}`, { problemField: { field: 'relatedTicketId', reason } });
  }
}

/** ADR-0076 §1: a ticket has at most 200 related tickets, checked on both tickets of a new relation. */
export class RelationLimitReachedError extends DomainError {
  readonly code = 'RELATION_LIMIT_REACHED';
  readonly what = 'relatedTickets';
  constructor() {
    super('The ticket has as many related tickets as it can keep');
  }
}

/**
 * ADR-0076 §1 (the rule of ADR-0066 §1): relating, unrelating and reading the related tickets are for the members of the OWNER help desk of the tickets. Who
 * sees a ticket without being of that team (a SUPERVISOR outside it, a specialist, another agent of the product) is refused.
 */
export class TicketRelationNotAllowedError extends DomainError {
  readonly code = 'TICKET_RELATION_NOT_ALLOWED';
  constructor() {
    super('The actor may not relate tickets of this help desk');
  }
}

/**
 * ADR-0173 §5: linking a ticket to a bulletin of Shirase, and taking the link away, are for the members of the ticket's OWNER help desk, the rule of relating: the
 * linked ones are who a common reply goes to. Who sees the ticket without being of that team is refused.
 */
export class TicketBulletinNotAllowedError extends DomainError {
  readonly code = 'TICKET_BULLETIN_NOT_ALLOWED';
  constructor() {
    super('The actor may not link the tickets of this help desk to a bulletin');
  }
}

/** ADR-0173 §5: a ticket is linked to a published bulletin of the organization, open or closed. */
export class BulletinNotAvailableError extends DomainError {
  readonly code = 'BULLETIN_NOT_AVAILABLE';
  constructor() {
    super('The bulletin does not exist or is not published');
  }
}

/** ADR-0076 §3: no common reply with this id in the organization, or the actor is not of the help desk it was sent from. */
export class CommonReplyNotFoundError extends DomainError {
  readonly code = 'COMMON_REPLY_NOT_FOUND';
  constructor() {
    super('Common reply not found');
  }
}

/** ADR-0076 §3: the escalation whose tickets a common reply would go to does not exist, or the actor does not see its origin ticket. */
export class CommonReplyGroupNotFoundError extends DomainError {
  readonly code = 'COMMON_REPLY_GROUP_NOT_FOUND';
  constructor() {
    super('The group of tickets of the common reply was not found');
  }
}

/** ADR-0076 §3 (golden rule 1): only a member of the help desk that owns the tickets of the group sends them a common reply. */
export class CommonReplyNotAllowedError extends DomainError {
  readonly code = 'COMMON_REPLY_NOT_ALLOWED';
  constructor() {
    super('The actor may not send a common reply to these tickets');
  }
}

/** ADR-0076 §5: only the author undoes a common reply. */
export class CommonReplyCancelNotAllowedError extends DomainError {
  readonly code = 'COMMON_REPLY_CANCEL_NOT_ALLOWED';
  constructor() {
    super('Only the author may undo a common reply');
  }
}

/**
 * Why the tickets chosen for a common reply were refused (ADR-0076 §3): none, more than 200, the same one twice, one outside the group, or one that can never
 * take a reply (in triage, discarded, frozen, CLOSED). A closed set.
 */
export type CommonReplyTicketsRefusal = 'EMPTY' | 'TOO_MANY' | 'DUPLICATE' | 'NOT_IN_GROUP' | 'PENDING_TRIAGE' | 'DISCARDED' | 'FROZEN' | 'CLOSED';

/** ADR-0076 §3: the tickets chosen for a common reply are refused as a whole. Names the field and the reason, never a ticket. */
export class CommonReplyTicketsRefusedError extends DomainError {
  readonly code = 'COMMON_REPLY_TICKETS_REFUSED';
  constructor(readonly reason: CommonReplyTicketsRefusal) {
    super(`The tickets of the common reply were refused: ${reason}`, { problemField: { field: 'ticketIds', reason } });
  }
}

/**
 * ADR-0084 §2: the tickets of a bulk action that the actor sees belong to more than one product. Refuses the whole action and names the field, never a ticket
 * or a product. Only the tickets the actor sees count: one they do not see is reported as not found and decides nothing.
 */
export class TicketsOfSeveralProductsError extends DomainError {
  readonly code = 'TICKETS_OF_SEVERAL_PRODUCTS';
  constructor() {
    super('The tickets of the bulk action belong to more than one product', { problemField: { field: 'ticketIds' } });
  }
}

/** ADR-0084 §3: the workflow version of the ticket has no edge from its status to an active status of the category asked for. */
export class NoTransitionToCategoryError extends DomainError {
  readonly code = 'NO_TRANSITION_TO_CATEGORY';
  constructor() {
    super('The workflow of the ticket has no transition from its status to a status of that category');
  }
}

/** ADR-0084 §3: the workflow version of the ticket has more than one edge from its status to an active status of the category asked for, so none is chosen. */
export class SeveralTransitionsToCategoryError extends DomainError {
  readonly code = 'SEVERAL_TRANSITIONS_TO_CATEGORY';
  constructor() {
    super('The workflow of the ticket has more than one transition from its status to a status of that category');
  }
}

/**
 * ADR-0110 §2: the product an internal request is sent to does not receive them, is the origin ticket's own product, is inactive or does not exist. One code for
 * all of them: the agent chose from the list of targets, and which of these it is says nothing they can act on.
 */
export class InternalRequestTargetNotAvailableError extends DomainError {
  readonly code = 'INTERNAL_REQUEST_TARGET_NOT_AVAILABLE';
  constructor() {
    super('The product does not receive internal requests from this ticket', { problemField: { field: 'targetProductId' } });
  }
}

/**
 * ADR-0110 §5: only the interlocutor of an internal request writes to the other product from the origin ticket: the origin ticket's current assignee, else the
 * agent who opened the request when it has none. Any other reader of the origin ticket reads the conversation and does not write in it (reassign the ticket).
 */
export class InternalRequestReplyNotAllowedError extends DomainError {
  readonly code = 'INTERNAL_REQUEST_REPLY_NOT_ALLOWED';
  constructor() {
    super('Only the interlocutor of the internal request writes to the other product');
  }
}

/** A dependency that was still open when a resolving move was asked for (ADR-0110 §3-§4): the dependent ticket, its number and its product. No customer data. */
export interface OpenDependencyRef {
  readonly ticketId: string;
  readonly number: string;
  readonly productId: string;
}

/**
 * ADR-0110 §3, the weak block: the move would resolve the ticket (a SOLVED or CLOSED category) while tickets of other products it depends on are open, and the
 * command did not confirm it. The problem lists them (`openDependencies`) so the panel can ask; the same command with the confirmation applies the move.
 */
export class TicketHasOpenDependenciesError extends DomainError {
  readonly code = 'TICKET_HAS_OPEN_DEPENDENCIES';
  constructor(readonly openDependencies: readonly OpenDependencyRef[]) {
    super(`The ticket has ${openDependencies.length} open dependencies: resolving it needs the explicit confirmation`, {
      problemMembers: { openDependencies: openDependencies.map(({ ticketId, number, productId }) => ({ ticketId, number, productId })) },
    });
  }
}

/** ADR-0118 §2-§3, §6: why one key of a request's custom field values was refused. A fixed code; never the value itself (golden rule 7). */
export type CustomFieldErrorReason = 'TYPE' | 'EMPTY' | 'TOO_LONG' | 'MULTILINE' | 'INVALID_DATE' | 'NOT_AN_OPTION' | 'REQUIRED' | 'NOT_AVAILABLE';

/** One refused key, as the `customFieldErrors` extension member names it: the field's key (an identifier an admin chose, never a value) and the reason. */
export interface CustomFieldError {
  readonly key: string;
  readonly reason: CustomFieldErrorReason;
}

const customFieldMembersOf = (errors: readonly CustomFieldError[]) => ({ customFieldErrors: errors.map(({ key, reason }) => ({ key, reason })) });

/**
 * ADR-0118 §3: a value was given for a key that is no field the request may fill: unknown to the product's catalog, archived, hidden for the ticket's topic (after
 * conditions) or, for the customer, not visible to the customer. Every refused key goes in `customFieldErrors`, the other problems of the request included; `errors[]`
 * stays reserved for request validation. Keys and codes only.
 */
export class CustomFieldNotAvailableError extends DomainError {
  readonly code = 'CUSTOM_FIELD_NOT_AVAILABLE';
  constructor(readonly customFieldErrors: readonly CustomFieldError[]) {
    super(`${customFieldErrors.length} custom field value(s) cannot be taken`, { problemMembers: customFieldMembersOf(customFieldErrors) });
  }
}

/** ADR-0118 §3, §6: a value does not fit its field, or a REQUIRED field is missing (at opening) or would be cleared (on an edit). Keys and codes only. */
export class CustomFieldInvalidError extends DomainError {
  readonly code = 'CUSTOM_FIELD_INVALID';
  constructor(readonly customFieldErrors: readonly CustomFieldError[]) {
    super(`${customFieldErrors.length} custom field value(s) are invalid`, { problemMembers: customFieldMembersOf(customFieldErrors) });
  }
}

/**
 * ADR-0118 §10: the customer edits the custom fields of their ticket only while it is not in a SOLVED or CLOSED category, nor discarded. The error does not say
 * which: a customer is never told of a discard (ADR-0024).
 */
export class CustomFieldsNotEditableError extends DomainError {
  readonly code = 'CUSTOM_FIELDS_NOT_EDITABLE';
  constructor() {
    super('The custom fields of this ticket cannot be edited now');
  }
}

/**
 * ADR-0118 §10 over ADR-0063 §2: every agent with a role in the ticket's product edits its custom fields, as its topic. Whoever sees the ticket and may not (no such
 * agent today, but an actor kind added later) gets this; whoever does not see it is told it does not exist.
 */
export class CustomFieldsChangeNotAllowedError extends DomainError {
  readonly code = 'CUSTOM_FIELDS_CHANGE_NOT_ALLOWED';
  constructor() {
    super('This actor cannot change the custom fields of this ticket');
  }
}
