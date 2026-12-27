import type { InsufficientScopeError } from '../../identity/domain/api-key.errors.js';
import { requireScopes } from '../../identity/application/require-scopes.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { isGroupContact } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { duplicatedFieldFiles, fileFieldIdsOf } from '../domain/custom-field-files.js';
import { isAcceptableMessageBody, Message } from '../domain/message.js';
import { cleanSystemContext, isSourcePageFrom, withoutSourcePage } from '../domain/system-context.js';
import { applyCustomFieldChanges, contextCustomFieldValues, CustomFieldEditor } from '../domain/ticket-custom-fields.js';
import type { CustomFieldChanges, TicketCustomFieldValue } from '../domain/ticket-custom-fields.js';
import { CustomFieldInvalidError } from '../domain/ticketing.errors.js';
import type { CustomFieldNotAvailableError } from '../domain/ticketing.errors.js';
import type { SystemContext, SystemContextInput } from '../domain/system-context.js';
import type { MessageRepository } from '../domain/message.repository.js';
import { cleanExternalId, cleanSubject, Ticket } from '../domain/ticket.js';
import { TicketNumber } from '../domain/ticket-number.js';
import type { ExternalTicketKey, TicketRepository } from '../domain/ticket.repository.js';
import { DEFAULT_PRIORITY, isTicketPriority, TicketSource } from '../domain/ticket-vocabulary.js';
import {
  AliasNotAvailableError,
  AttachmentNotFoundError,
  AttachmentUploadNotAllowedError,
  InvalidMessageDataError,
  InvalidTicketDataError,
  OpenTicketNotAllowedError,
  ProductNotAcceptingTicketsError,
  TicketAlreadyExistsError,
  TopicNotAvailableError,
} from '../domain/ticketing.errors.js';
import type { RequesterConflictError } from '../domain/ticketing.errors.js';
import { attachmentIdsOf, linkCustomerAttachments, linkCustomerFieldAttachments } from './link-attachments.js';
import type { FieldFiles, LinkFieldAttachmentsError, MessageAttachments } from './link-attachments.js';
import type { BulletinDirectory } from './ports/bulletin.directory.js';
import type { ContactDirectory, RequesterClaims } from './ports/contact.directory.js';
import type { ProductIntakeDirectory } from './ports/product-intake.directory.js';
import type { TicketAliasDirectory } from './ports/ticket-alias.directory.js';
import type { TicketNumberSequence } from './ports/ticket-number-sequence.js';
import type { TopicDirectory } from './ports/topic.directory.js';
import type { WidgetOriginDirectory, WidgetOriginOwner } from './ports/widget-origin.directory.js';
import type { CustomFieldFormDirectory, HostFieldOption, HostFieldOptions } from './ports/custom-field-form.directory.js';
import type { TicketSlaKeeper } from './ticket-sla-keeper.js';

export interface OpenTicketCommand {
  /** Who runs it: a customer of the product (the widget) or its backend with an API key that holds `tickets:create`. The product comes from here, never from the body. */
  readonly actor: ActorRef;
  /** The request, which is the first message of the ticket (PUBLIC, written by the requester). Personal data. */
  readonly body: string;
  /** The sender's own id for this request: a retry with the same one answers the same ticket (docs/04). */
  readonly externalId?: string;
  /** What the creator says the ticket is about (ADR-0039): optional, kept trimmed and in NFC, 1 to 200 characters. Personal data. */
  readonly subject?: string;
  /** An ACTIVE topic of the product; through an alias, one of the subtree of its level-1 topic (ADR-0116 §9). */
  readonly topicId?: string;
  /** ADR-0116 §9: the alias a customer of a group's widget chose, required for them; it names the product. Anyone else sending one is refused (422). */
  readonly aliasId?: string;
  /** One of LOW, NORMAL, HIGH, URGENT; NORMAL by default. */
  readonly priority?: string;
  /** Who a backend opens the ticket for. Required for a service; a customer is the requester and this is ignored. Personal data. */
  readonly requester?: RequesterClaims;
  /**
   * ADR-0111 §1: the customer's pending uploads (`POST /v1/me/attachments`) the first message carries, linked in its transaction. A customer only: a service
   * that sends any is refused (403), and the text is still required (the subject and the excerpt come from it, ADR-0039).
   */
  readonly attachmentIds?: readonly string[];
  /**
   * ADR-0173 §4: the bulletin of Shirase a customer writes for («Abrir consulta»): the ticket is born linked to it. Never refused, since a bulletin keeps nobody from
   * writing: one their widget does not show them is dropped, and so is any a service sends.
   */
  readonly bulletinId?: string;
  /**
   * ADR-0118 §8: where the ticket was opened and the customer's technical data, as the widget (or a backend) sent them. Never refused: what may not be kept is
   * dropped, and the page is kept only from an origin the widget allows (ADR-0044). Agents only; never in an event or a log line (golden rule 7).
   */
  readonly systemContext?: SystemContextInput;
  /**
   * ADR-0118 §3, §6: the custom field values of the form, by key (`null`: no value). Validated here against the product's catalog and the topic's form, conditions
   * included, whether the request names any or not: the REQUIRED fields must have one. Never in an event or a log line (golden rule 7).
   */
  readonly customFields?: CustomFieldChanges;
  /**
   * ADR-0118 §7, §8: what the verified token of THIS request carried besides the customer (`tasuke_fields`, `tasuke_context`), for a customer only: HOST values are
   * checked against its options. Data, never authorization (golden rule 9); a service has no customer token, so this is not read for one.
   */
  readonly tokenData?: CustomerTokenFieldData;
  /**
   * ADR-0118 §8: the product's context, by key, unsigned: what the widget's `context` (a customer) or a product backend sent. Never refused: only active CONTEXT
   * fields keep a value (a customer's only for `trust: PAGE` fields, a backend's for both trusts), of their type, from at most the first 20 keys; the rest is dropped.
   * Never in an event or a log line (golden rule 7).
   */
  readonly context?: Readonly<Record<string, unknown>>;
  readonly correlationId?: string;
}

/** ADR-0118 §7, §8: the custom field data of a customer's verified token, keyed by field key (flat, also in a group's token: Q3). */
export interface CustomerTokenFieldData {
  readonly fieldOptions: Readonly<Record<string, readonly HostFieldOption[]>>;
  readonly context: Readonly<Record<string, string | number>>;
}

export interface OpenTicketResult {
  readonly ticketId: string;
  /** `{PREFIX}-{sequence}`. */
  readonly number: string;
  /** False when the request had been made before: the ticket of that request is answered and nothing is written. */
  readonly created: boolean;
}

export type OpenTicketError =
  | InsufficientScopeError
  | OpenTicketNotAllowedError
  | AliasNotAvailableError
  | ProductNotAcceptingTicketsError
  | TopicNotAvailableError
  | InvalidTicketDataError
  | InvalidMessageDataError
  | RequesterConflictError
  | TicketAlreadyExistsError
  | AttachmentUploadNotAllowedError
  | LinkFieldAttachmentsError
  | CustomFieldNotAvailableError
  | CustomFieldInvalidError
  | ConcurrencyError;

interface Origin {
  readonly productId: string;
  readonly source: TicketSource;
  /** ADR-0116 §8: the way a group's customer came in; none for anyone else. */
  readonly entry?: Entry;
}

interface Entry {
  readonly groupId: string;
  readonly aliasId: string;
  readonly aliasLabel: string;
  /** The alias's level-1 topic: the ticket's topic when none was chosen, and the root of the ones that may be. */
  readonly topicId: string;
  readonly offered: boolean;
}

/**
 * ADR-0118 §7: where the HOST values of a new ticket come from. A customer chooses among the options of the token of this very request (none: the HOST fields are not
 * in their form); a product's backend is the product itself and gives any `{ value, label }`.
 */
function hostOptionsOf(command: OpenTicketCommand): HostFieldOptions {
  return command.actor.type === 'CONTACT' ? (command.tokenData?.fieldOptions ?? {}) : 'LABELLED';
}

/** §8: at most 20 context keys per request; the ones past the twentieth are dropped. */
export const MAX_CONTEXT_KEYS = 20;

const firstKeys = (values: Readonly<Record<string, unknown>> | undefined): Record<string, unknown> => Object.fromEntries(Object.entries(values ?? {}).slice(0, MAX_CONTEXT_KEYS));

/**
 * ADR-0118 §8: the channels the CONTEXT values of a new ticket come through. A customer's `context` is the page's, unsigned, and only the token of this request is
 * signed; a product backend is the product itself, so its `context` counts for both trusts (and a token it did not present is never read).
 */
function contextOf(command: OpenTicketCommand): { page: Record<string, unknown>; token: Record<string, unknown> } {
  const page = firstKeys(command.context);
  return command.actor.type === 'CONTACT' ? { page, token: firstKeys(command.tokenData?.context) } : { page, token: page };
}

/**
 * Opens a ticket (docs/04, ADR-0018, ADR-0020, ADR-0025). The adapter only translates a request into this command with an
 * identified actor (golden rule 3): a customer of the widget (source WEB) or a product's backend with its key (source API). Email
 * has no adapter yet. What it does, in this order:
 *
 * 1. Authorizes the actor and takes the product from it. Checks everything it can check without writing anything: the body, the
 *    priority, the topic's spelling and the sender's id, so that a request that cannot open a ticket never creates a contact or
 *    spends a number.
 * 2. Idempotency: a request that was made before (same product, source and external id) answers the ticket it opened, writing
 *    nothing, even when the product has stopped taking tickets since. A customer cannot be answered the ticket of another
 *    customer who used the same id: that is a conflict.
 * 3. Asks the products context whether the product takes tickets (ADR-0020), which team owns them (ADR-0025) and where they
 *    start. A product without its level-1 team is refused.
 * 4. Resolves the contact (an API caller names one; the contacts context finds or creates it) BEFORE the transaction: its own
 *    unit of work must be the outermost one (ADR-0032).
 * 5. Reserves the number BEFORE the transaction too: it is not rolled back with the ticket, so a ticket that is not saved leaves
 *    a gap, which is expected (ADR-0018).
 * 6. Saves the ticket and its first message in one transaction. Under a race for the same key the unique index lets one win; the
 *    loser's transaction is rolled back and it answers the winner, since it is a retry.
 */
export class OpenTicket {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly messages: MessageRepository,
    private readonly numbers: TicketNumberSequence,
    private readonly intake: ProductIntakeDirectory,
    private readonly topics: TopicDirectory,
    private readonly contacts: ContactDirectory,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** The customer's SLA clocks (ADR-0058), kept in the unit of work of the change. */
    private readonly sla: TicketSlaKeeper,
    /** ADR-0116 §9: the aliases of the groups, through which a group's customer opens a ticket. */
    private readonly aliases: TicketAliasDirectory,
    /** ADR-0118 §8 over ADR-0044: the origins a product's or a group's widget allows, which the source page of a new ticket must come from. */
    private readonly origins: WidgetOriginDirectory,
    /** ADR-0118 §3-§5: the custom field form of the product for the ticket's topic, which the values of a new ticket must fit. */
    private readonly forms: CustomFieldFormDirectory,
    /** ADR-0173 §4: whether the widget of the customer shows them the bulletin they write for. */
    private readonly bulletins: Pick<BulletinDirectory, 'isShownTo'>,
    /** The customer's uploads and the limits of the installation (ADR-0111 §1); without them a request with files is a wiring fault. */
    private readonly files?: MessageAttachments,
  ) {}

  async execute(command: OpenTicketCommand): Promise<Result<OpenTicketResult, OpenTicketError>> {
    const origin = await this.originOf(command);
    if (origin.isErr()) return origin;
    const { productId, source, entry } = origin.unwrap();
    // ADR-0111 §2: a service uploads nothing; whose its upload would be (the key or the requester) is for a later ADR.
    if ((command.attachmentIds?.length ?? 0) > 0 && command.actor.type !== 'CONTACT') return Err(new AttachmentUploadNotAllowedError());

    // Nothing below writes until the transaction: refuse what can be refused first.
    if (!isAcceptableMessageBody(command.body)) return Err(new InvalidMessageDataError('body'));
    const priority = command.priority ?? DEFAULT_PRIORITY;
    if (!isTicketPriority(priority)) return Err(new InvalidTicketDataError('priority'));
    const topicId = command.topicId === undefined ? undefined : canonicalUuid(command.topicId);
    if (command.topicId !== undefined && topicId === undefined) return Err(new InvalidTicketDataError('topicId'));
    const externalId = command.externalId === undefined ? undefined : cleanExternalId(command.externalId);
    if (command.externalId !== undefined && externalId === undefined) return Err(new InvalidTicketDataError('externalId'));
    const subject = command.subject === undefined ? undefined : cleanSubject(command.subject);
    if (command.subject !== undefined && subject === undefined) return Err(new InvalidTicketDataError('subject'));
    if (command.actor.type === 'SERVICE' && command.requester === undefined) return Err(new InvalidTicketDataError('contact'));
    const attachmentIds = attachmentIdsOf(command.attachmentIds);
    if (attachmentIds === undefined) return Err(new AttachmentNotFoundError()); // a value that is not an id names no file

    // A replay writes nothing (ADR-0034 §1), so it is answered before asking whether the product still takes tickets.
    const key: ExternalTicketKey | undefined = externalId === undefined ? undefined : { productId, source, externalId };
    if (key !== undefined) {
      const earlier = await this.tickets.findByExternalId(key);
      if (earlier.isSome()) return this.replayOf(command.actor, earlier.unwrap());
    }
    if (entry !== undefined && !entry.offered) return Err(new AliasNotAvailableError()); // kept by the group, offered again later (ADR-0116 §10)
    const ready = await this.intake.intakeFor(productId);
    if (ready.isNone()) return Err(new ProductNotAcceptingTicketsError());
    const product = ready.unwrap();
    if (topicId !== undefined && !(await this.isAvailableTopic(productId, topicId, entry))) return Err(new TopicNotAvailableError());
    const customFields = await this.customFieldsOf(productId, topicId ?? entry?.topicId ?? null, command.customFields ?? {}, { hostOptions: hostOptionsOf(command), context: contextOf(command) }, command.actor.type === 'CONTACT', attachmentIds);
    if (customFields.isErr()) return customFields;
    const { values: customFieldValues, files: fieldFiles } = customFields.unwrap();
    const systemContext = await this.systemContextOf(command.systemContext, entry === undefined ? { productId } : { groupId: entry.groupId });
    const bulletinId = await this.bulletinOf(command);

    let contactId: string;
    if (command.actor.type === 'CONTACT') {
      contactId = command.actor.contactId;
    } else {
      const resolved = await this.contacts.resolve({ actor: command.actor, requester: command.requester as RequesterClaims, correlationId: command.correlationId });
      if (resolved.isErr()) return resolved;
      contactId = resolved.unwrap().contactId;
    }
    const snapshot = await this.contacts.snapshotOf(contactId);
    if (snapshot.isNone()) return Err(new InvalidTicketDataError('contactId')); // the actor names a contact that does not exist
    const number = TicketNumber.of(product.prefix, await this.numbers.next(product.prefix));
    if (number.isErr()) return number;

    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    // The driver re-runs the callback after a transient error: the aggregates (ids, state, pending events) are built per attempt.
    const saved = await this.unitOfWork.run(async (): Promise<Result<{ ticketId: string; number: string }, InvalidTicketDataError | InvalidMessageDataError | TicketAlreadyExistsError | LinkFieldAttachmentsError | ConcurrencyError>> => {
      const firstMessageId = ctx.nextId();
      const opened = Ticket.open(
        {
          number: number.unwrap(),
          productId,
          ownerTeamId: product.ownerTeamId,
          statusId: product.statusId,
          workflowVersion: product.workflowVersion,
          source,
          priority,
          topicId: topicId ?? entry?.topicId ?? null,
          externalId: externalId ?? null,
          contactId,
          contact: snapshot.unwrap(),
          firstMessageId,
          firstMessageBody: command.body,
          subject: subject ?? null,
          ...(entry === undefined ? {} : { groupId: entry.groupId, aliasId: entry.aliasId, aliasLabel: entry.aliasLabel }),
          systemContext,
          customFields: customFieldValues,
          bulletinId,
        },
        ctx,
      );
      if (opened.isErr()) return opened;
      const ticket = opened.unwrap();
      await this.sla.start(ticket, ctx);
      // ADR-0143 §4: the files given to the fields join the first message too (after its own), so the conversation shows them with the label of their field.
      const first = Message.openingMessage({ id: firstMessageId, ticketId: ticket.id, contactId, body: command.body, attachmentIds: [...attachmentIds, ...fieldFiles.flatMap((field) => field.attachmentIds)] }, ctx);
      if (first.isErr()) return first;
      const savedTicket = await this.tickets.save(ticket);
      if (savedTicket.isErr()) return savedTicket;
      const savedMessage = await this.messages.save(first.unwrap());
      if (savedMessage.isErr()) return savedMessage;
      if (attachmentIds.length > 0 || fieldFiles.length > 0) {
        if (this.files === undefined) throw new Error('OpenTicket was wired without attachments');
        // ADR-0116 §9: a group's widget uploads for the group, which names no product; a product's widget for its product.
        const owner = entry === undefined ? { productId } : { groupId: entry.groupId };
        const target = { messageId: firstMessageId, ticketId: ticket.id, contactId, ...owner };
        const linked = await linkCustomerAttachments(this.files, attachmentIds, target);
        if (linked.isErr()) return linked;
        // ADR-0143 §6: the files of the FILE fields, in the same unit of work, with their own quota apart from the message's limits.
        const inFields = await linkCustomerFieldAttachments(this.files, fieldFiles, target);
        if (inFields.isErr()) return inFields;
      }
      return Ok({ ticketId: ticket.id, number: ticket.number });
    });

    if (saved.isErr()) {
      // Lost the race for the key: the transaction was rolled back, so the winner is read in a fresh one and this request is its retry.
      if (key !== undefined && saved.unwrapErr() instanceof TicketAlreadyExistsError) {
        const winner = await this.tickets.findByExternalId(key);
        if (winner.isSome()) return this.replayOf(command.actor, winner.unwrap());
      }
      return saved;
    }
    return Ok({ ...saved.unwrap(), created: true });
  }

  /**
   * Who may open a ticket, and where and how it comes in. A service must hold `tickets:create` (golden rule 9: the use case asks, not only the guard). A group's
   * customer opens it in the product of the alias they chose (ADR-0116 §9); a product's widget and a key offer no alias, so one sent with them is refused.
   */
  private async originOf(command: OpenTicketCommand): Promise<Result<Origin, InsufficientScopeError | OpenTicketNotAllowedError | AliasNotAvailableError | InvalidTicketDataError>> {
    const { actor } = command;
    if (actor.type === 'CONTACT' && isGroupContact(actor)) {
      const aliasId = command.aliasId === undefined ? undefined : canonicalUuid(command.aliasId);
      if (aliasId === undefined) return Err(new InvalidTicketDataError('aliasId'));
      const found = await this.aliases.aliasOf(actor.groupId, aliasId);
      if (found.isNone()) return Err(new AliasNotAvailableError());
      const alias = found.unwrap();
      const entry: Entry = { groupId: actor.groupId, aliasId, aliasLabel: alias.label, topicId: alias.topicId, offered: alias.offered };
      return Ok({ productId: alias.productId, source: TicketSource.WEB, entry });
    }
    if (command.aliasId !== undefined && (actor.type === 'CONTACT' || actor.type === 'SERVICE')) return Err(new AliasNotAvailableError());
    if (actor.type === 'CONTACT') return Ok({ productId: actor.productId, source: TicketSource.WEB });
    if (actor.type === 'SERVICE') {
      const scoped = requireScopes(actor, ['tickets:create']);
      return scoped.isErr() ? scoped : Ok({ productId: actor.productId, source: TicketSource.API });
    }
    return Err(new OpenTicketNotAllowedError());
  }

  /** ADR-0173 §4: the bulletin the ticket is born linked to: one the widget of this customer shows them now, or none. */
  private async bulletinOf({ actor, bulletinId }: OpenTicketCommand): Promise<string | null> {
    const id = bulletinId === undefined ? undefined : canonicalUuid(bulletinId);
    return id !== undefined && actor.type === 'CONTACT' && (await this.bulletins.isShownTo(actor, id)) ? id : null;
  }

  /**
   * ADR-0118 §8: the system context the ticket keeps, cleaned by the domain, with its page only when the page's origin is one the widget it came through allows
   * (ADR-0044): the group's for a customer of a group, the product's for a customer of the product and for its backend. The same rule as the CORS of the customer
   * routes: the normalized origin is in the list, and an empty list allows none. What is not allowed is dropped, never refused; the origins are asked only for a page.
   */
  private async systemContextOf(input: SystemContextInput | undefined, owner: WidgetOriginOwner): Promise<SystemContext | null> {
    const context = cleanSystemContext(input);
    if (context === null || context.sourcePage === null) return context;
    const allowed = await this.origins.allowedOriginsOf(owner);
    return isSourcePageFrom(context.sourcePage, allowed) ? context : withoutSourcePage(context);
  }

  /**
   * ADR-0118 §3, §6: the values the new ticket keeps, validated in the use case (golden rule 3) against the form the products context resolves for the topic with
   * these same values: every key a visible field of the catalog, every value fitting its type, and every REQUIRED field (conditions included) given. Asked before
   * anything is written, like the topic. A product without fields answers an empty form, so a request with none opens as before.
   *
   * ADR-0143 §3, §6: a `FILE` field's value is a list of the customer's uploads, which only a customer (`uploads`) may give: a service's value for one is 403, and
   * a REQUIRED one is not asked of a service (the ticket opens without it, marked as missing, like an e-mail's). The ids are made canonical here, each field's
   * (`files`, to link inside the unit of work) apart from the others and from the message's `attachmentIds`.
   */
  private async customFieldsOf(
    productId: string,
    topicId: string | null,
    changes: CustomFieldChanges,
    from: { readonly hostOptions: HostFieldOptions; readonly context: { readonly page: Record<string, unknown>; readonly token: Record<string, unknown> } },
    uploads: boolean,
    messageAttachmentIds: readonly string[],
  ): Promise<Result<{ values: TicketCustomFieldValue[]; files: FieldFiles[] }, CustomFieldNotAvailableError | CustomFieldInvalidError | AttachmentUploadNotAllowedError | AttachmentNotFoundError>> {
    const values = Object.fromEntries(Object.entries(changes).filter(([, value]) => value !== null && value !== undefined));
    const asked = await this.forms.formOf({ productId, topicId, values, ...from });
    if (!uploads && asked.fields.some((field) => field.type === 'FILE' && Object.hasOwn(values, field.key))) return Err(new AttachmentUploadNotAllowedError()); // §6: a service uploads nothing
    const form = uploads ? asked : { fields: asked.fields.map((field) => (field.type === 'FILE' && field.rule === 'REQUIRED' ? { ...field, rule: 'OPTIONAL' as const } : field)) };
    const kept = applyCustomFieldChanges({ form, current: [], changes, editor: CustomFieldEditor.OPEN });
    if (kept.isErr()) return kept;
    const files: FieldFiles[] = [];
    const given: TicketCustomFieldValue[] = [];
    for (const value of kept.unwrap()) {
      if (value.type !== 'FILE') {
        given.push(value);
        continue;
      }
      const ids = fileFieldIdsOf(value.key, value.value);
      if (ids.isErr()) return ids;
      files.push({ customFieldId: value.fieldId, key: value.key, attachmentIds: ids.unwrap(), accepts: form.fields.find((field) => field.fieldId === value.fieldId)?.definition?.accepts ?? [] });
      given.push({ ...value, value: ids.unwrap() });
    }
    const repeated = duplicatedFieldFiles(files, messageAttachmentIds);
    if (repeated.length > 0) return Err(new CustomFieldInvalidError(repeated));
    return Ok({ values: [...given, ...contextCustomFieldValues(form)], files }); // §8: CONTEXT values never refuse the ticket
  }

  /** An ACTIVE topic of the product; through an alias, also one of the subtree of its level-1 topic (ADR-0116 §9). */
  private async isAvailableTopic(productId: string, topicId: string, entry: Entry | undefined): Promise<boolean> {
    if (entry !== undefined && !(await this.topics.subtreeOf(entry.topicId)).includes(topicId)) return false;
    return this.topics.isActiveTopicOf(productId, topicId);
  }

  /** The ticket an earlier request opened. A customer is only answered their own: the id is theirs to choose, so another's would be a leak. */
  private replayOf(actor: ActorRef, earlier: Ticket): Result<OpenTicketResult, TicketAlreadyExistsError> {
    if (actor.type === 'CONTACT' && earlier.contactId !== actor.contactId) return Err(new TicketAlreadyExistsError('EXTERNAL_ID'));
    return Ok({ ticketId: earlier.id, number: earlier.number, created: false });
  }
}
