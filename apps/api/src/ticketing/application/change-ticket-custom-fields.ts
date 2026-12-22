import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { StatusCategory } from '../../shared/kernel/status-category.js';
import type { StatusCategory as Category } from '../../shared/kernel/status-category.js';
import type { Ticket } from '../domain/ticket.js';
import { applyCustomFieldChanges, CustomFieldEditor, customerVisibleCustomFields, customFieldValuesAfter } from '../domain/ticket-custom-fields.js';
import type { CustomFieldChanges, CustomFieldForm, TicketCustomFieldValue } from '../domain/ticket-custom-fields.js';
import type { MessageRepository } from '../domain/message.repository.js';
import type { TicketRepository } from '../domain/ticket.repository.js';
import type { CustomFieldNotAvailableError } from '../domain/ticketing.errors.js';
import { CustomFieldsChangeNotAllowedError, CustomFieldsNotEditableError, TicketNotFoundError } from '../domain/ticketing.errors.js';
import type { CustomFieldInvalidError, TicketAlreadyExistsError, TicketNotModifiableError } from '../domain/ticketing.errors.js';
import { planFileFields } from './change-file-fields.js';
import type { FileFieldEditor, FileFieldsError } from './change-file-fields.js';
import type { MessageAttachments } from './link-attachments.js';
import { withGroupMembers } from './group-reach.js';
import type { GroupMembers } from './group-reach.js';
import { categoryOfTicket, loadTicket } from './load-ticket.js';
import type { CustomFieldFormDirectory, HostFieldOption, HostFieldOptions } from './ports/custom-field-form.directory.js';
import type { StatusDirectory } from './ports/status.directory.js';
import type { TicketAccessPolicy } from './ticket-access.policy.js';

export interface ChangeTicketCustomFieldsCommand {
  readonly actor: ActorRef;
  readonly ticketId: string;
  /** The values to set, by key, and `null` for the ones to clear; the ones it does not name stay. Never in an event's metadata or a log line (golden rule 7). */
  readonly values: CustomFieldChanges;
  /**
   * ADR-0118 §7, the customer's edit only: the options the verified token of THIS request signed for HOST fields, by key; a HOST value must be one of them. Absent:
   * the token brought none, so no HOST field is editable. An agent gives `{ value, label }` instead and this is not read.
   */
  readonly hostOptions?: Readonly<Record<string, readonly HostFieldOption[]>>;
  readonly correlationId?: string;
}

/** The values of the ticket after the change: all of them for an agent, the ones visible to the customer for the customer. `changed` is `false` when nothing was written. */
export interface ChangeTicketCustomFieldsResult {
  readonly customFields: TicketCustomFieldValue[];
  readonly changed: boolean;
}

export type ValuesError = CustomFieldNotAvailableError | CustomFieldInvalidError | FileFieldsError | TicketNotModifiableError | TicketAlreadyExistsError | ConcurrencyError;

export type ChangeTicketCustomFieldsError = TicketNotFoundError | CustomFieldsChangeNotAllowedError | ValuesError;
export type ChangeMyTicketCustomFieldsError = TicketNotFoundError | CustomFieldsNotEditableError | ValuesError;

export interface ChangeCustomFieldsDeps {
  readonly tickets: TicketRepository;
  readonly forms: CustomFieldFormDirectory;
  /** ADR-0143: the rows of the files and the limits; absent in a wiring without attachments, where naming a FILE field is a bug. */
  readonly files?: MessageAttachments | undefined;
}

/**
 * The shared part of both edits (ADR-0118 §3, §10): the form the products context resolves for the ticket's topic with the values AFTER the change (so conditions
 * are evaluated again), the domain's rules for the editor, then the aggregate keeps the result and records `ticket-custom-fields-changed` with every value that
 * entered, changed or left. Answers the form too, for the view of the result. `origin`: the answers of the link of a request (ADR-0145 §7).
 */
export async function changeCustomFieldsOf(
  deps: ChangeCustomFieldsDeps,
  ticket: Ticket,
  category: Category | undefined,
  values: CustomFieldChanges,
  /** `fieldRequestId`: which request the answers of a link are of (ADR-0163 §8). */
  editor: { readonly editor: CustomFieldEditor; readonly hostOptions: HostFieldOptions; readonly fieldRequestId?: string },
  files: FileFieldEditor,
  ctx: DomainContext,
  origin?: 'FIELD_REQUEST',
): Promise<Result<{ form: CustomFieldForm; changed: boolean }, ValuesError>> {
  const productId = ticket.productId as string; // `mayChangeCustomFields` refused a ticket without a product before this
  const current = ticket.customFields;
  const form = await deps.forms.formOf({ productId, topicId: ticket.toSnapshot().topicId, values: customFieldValuesAfter(current, values), hostOptions: editor.hostOptions });
  const next = applyCustomFieldChanges({ form, current, changes: values, editor: editor.editor, fieldRequestId: editor.fieldRequestId });
  if (next.isErr()) return next;
  // ADR-0143 §7, §8: the files of a FILE field are linked to it, or taken out, in this unit of work with the value, after everything is checked.
  const plan = await planFileFields(deps.files, files, { ticket, form, current, next: next.unwrap(), changes: values });
  if (plan.isErr()) return plan;
  const changed = ticket.changeCustomFields(plan.unwrap().values, category, ctx, origin);
  if (changed.isErr()) return changed;
  if (changed.unwrap().length === 0) return Ok({ form, changed: false });
  const saved = await deps.tickets.save(ticket);
  if (saved.isErr()) return saved;
  const written = await plan.unwrap().write();
  return written.isErr() ? written : Ok({ form, changed: true });
}

/**
 * `ChangeTicketCustomFields` (ADR-0118 §10 over ADR-0063 §2): every agent with a role in the ticket's product edits its custom field values, as its topic; whoever does
 * not read the ticket is told it does not exist. The ticket's state comes first: a CLOSED or discarded ticket answers 409, a SOLVED one still takes them (§6). The
 * values must fit the form of the ticket's topic now: a hidden or archived field takes no change, a REQUIRED field is never cleared, and the REQUIRED fields it does
 * not name are not asked for (the panel shows them as missing). A change of nothing writes nothing.
 */
export class ChangeTicketCustomFields {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly statuses: StatusDirectory,
    private readonly forms: CustomFieldFormDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** ADR-0143 §8: the files of the conversation an agent may give a FILE field, and the messages that say whose they are. */
    private readonly files?: MessageAttachments,
    private readonly messages?: MessageRepository,
  ) {}

  async execute(command: ChangeTicketCustomFieldsCommand): Promise<Result<ChangeTicketCustomFieldsResult, ChangeTicketCustomFieldsError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    return this.unitOfWork.run(async (): Promise<Result<ChangeTicketCustomFieldsResult, ChangeTicketCustomFieldsError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (!this.access.canRead(command.actor, ticket)) return Err(new TicketNotFoundError());
      if (!this.access.canChangeCustomFields(command.actor, ticket)) return Err(new CustomFieldsChangeNotAllowedError());
      const category = await categoryOfTicket(this.statuses, ticket);
      const allowed = ticket.mayChangeCustomFields(category);
      if (allowed.isErr()) return allowed;
      // §7: an agent has no list of the customer's options; a HOST value is corrected as `{ value, label }`.
      const done = await changeCustomFieldsOf({ tickets: this.tickets, forms: this.forms, files: this.files }, ticket, category, command.values, { editor: CustomFieldEditor.AGENT, hostOptions: 'LABELLED' }, { kind: 'AGENT', messages: this.messages }, ctx);
      if (done.isErr()) return done;
      return Ok({ customFields: ticket.customFields, changed: done.unwrap().changed });
    });
  }
}

/**
 * `ChangeMyTicketCustomFields` (ADR-0118 §10): the customer who owns the ticket edits the values of the fields visible to them and not hidden for its topic, with the
 * validations of the opening (a REQUIRED field is never cleared; conditions are evaluated again). Only while the ticket is not in a SOLVED or CLOSED category nor
 * discarded (409 `CUSTOM_FIELDS_NOT_EDITABLE`, which never says which). It is not a reply: it moves no status and no clock; the assignee is told in the panel by the
 * notifications context, from the event. Whoever does not own the ticket is told it does not exist.
 */
export class ChangeMyTicketCustomFields {
  constructor(
    private readonly tickets: TicketRepository,
    private readonly statuses: StatusDirectory,
    private readonly forms: CustomFieldFormDirectory,
    private readonly access: TicketAccessPolicy,
    private readonly unitOfWork: UnitOfWork,
    private readonly contexts: DomainContextFactory,
    /** ADR-0116 §9: the members of a group, for the tickets its customer owns; without it, only the ones that entered through the group. */
    private readonly groups?: GroupMembers,
    /** ADR-0143 §7: the rows of the customer's pending uploads and the limits. */
    private readonly files?: MessageAttachments,
  ) {}

  async execute(command: ChangeTicketCustomFieldsCommand): Promise<Result<ChangeTicketCustomFieldsResult, ChangeMyTicketCustomFieldsError>> {
    const ctx = this.contexts.create({ actor: command.actor, correlationId: command.correlationId });
    const actor = await withGroupMembers(this.groups, command.actor);
    return this.unitOfWork.run(async (): Promise<Result<ChangeTicketCustomFieldsResult, ChangeMyTicketCustomFieldsError>> => {
      const loaded = await loadTicket(this.tickets, command.ticketId);
      if (loaded.isErr()) return loaded;
      const ticket = loaded.unwrap();
      if (actor.type !== 'CONTACT' || this.access.viewerOf(actor, ticket).isNone()) return Err(new TicketNotFoundError());
      const category = await categoryOfTicket(this.statuses, ticket);
      // §10: a customer reads a discarded ticket in the category it had, and is never told of the discard (ADR-0024): the same refusal for the three.
      if (category === undefined || category === StatusCategory.SOLVED || category === StatusCategory.CLOSED || ticket.ticketState.type !== 'PRODUCT') return Err(new CustomFieldsNotEditableError());
      const done = await changeCustomFieldsOf({ tickets: this.tickets, forms: this.forms, files: this.files }, ticket, category, command.values, { editor: CustomFieldEditor.CUSTOMER, hostOptions: command.hostOptions ?? {} }, { kind: 'CUSTOMER', actor }, ctx);
      if (done.isErr()) return done;
      return Ok({ customFields: customerVisibleCustomFields(ticket.customFields, done.unwrap().form), changed: done.unwrap().changed });
    });
  }
}
