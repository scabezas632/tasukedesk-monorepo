import { checkCustomFieldValue, customFieldErrorsOf, TasukeApiError } from '@tasuke/sdk';
import type { CustomerEditableCustomField, CustomerTicketView, TicketCustomFieldValue } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { ReactiveController, ReactiveControllerHost, TemplateResult } from 'lit';
import { errorKeyOf } from '../api/error-copy.js';
import type { WidgetApi } from '../api/widget-api.js';
import type { MessageKey } from '../i18n/messages.js';
import { customFieldStyles, inputOf, problemKeyOf, renderCustomField, valueOf } from './custom-field-control.js';
import type { FieldInput } from './custom-field-control.js';

/** What the section needs of the element that shows it: the API of its connection, its copy, and an update when it changes. */
export interface TicketFieldsHost extends ReactiveControllerHost {
  readonly api: WidgetApi | undefined;
  t(key: MessageKey, params?: Readonly<Record<string, string>>): string;
}

/** The values a change sends: a new value, or `null` to clear one. */
type Changes = Record<string, string | number | boolean | readonly string[] | null>;

/** Two values are the same: equal scalars, or lists with the same options in the same order. */
const same = (a: unknown, b: unknown): boolean => (Array.isArray(a) && Array.isArray(b) ? a.length === b.length && a.every((item, i) => item === b[i]) : a === b);

/** ADR-0118 §10: no edits while the request is solved or closed; the API also refuses a discarded one (409 `CUSTOM_FIELDS_NOT_EDITABLE`). */
const isClosed = (ticket: CustomerTicketView): boolean => ticket.statusCategory === 'SOLVED' || ticket.statusCategory === 'CLOSED';

/**
 * ADR-0118 §10: «Datos de tu consulta» on the customer's request: each field they may edit, with its value or «Sin completar», and «Editar datos», which turns the list
 * into the same controls as «Nueva consulta» and saves through `PUT /v1/me/tickets/{id}/custom-fields`. Only what changed is sent (a value emptied is cleared with
 * `null`); the API checks everything again, conditions included, and its refusals go beside their fields. No editor while the request is solved or closed, nor once
 * the API said it takes no more changes (409 `CUSTOM_FIELDS_NOT_EDITABLE`). Nothing is shown when the request has no field the customer may see.
 */
export class TicketFields implements ReactiveController {
  /** The request the section is for; a new one leaves any editing behind. */
  private ticketId: string | undefined;
  private editing = false;
  private saving = false;
  private inputs: Record<string, FieldInput> = {};
  private errors: Record<string, MessageKey> = {};
  private formError: MessageKey | undefined;
  private saved = false;
  /** The API said this request takes no more changes. */
  private locked = false;
  /** The values the API answered after a save, shown until the request is read again. */
  private values: readonly TicketCustomFieldValue[] | undefined;
  /** The read of the request last shown: a newer one holds the values as they are now. */
  private seen: CustomerTicketView | undefined;

  constructor(private readonly host: TicketFieldsHost) {
    host.addController(this);
  }

  hostConnected(): void {}

  /** Follows the request shown: another one starts from nothing; a fresh read of the same one replaces the values a save answered. */
  private follow(ticket: CustomerTicketView): void {
    if (this.ticketId === ticket.id) {
      if (this.seen !== ticket && !this.saving) this.values = undefined;
      this.seen = ticket;
      return;
    }
    this.seen = ticket;
    this.ticketId = ticket.id;
    this.editing = false;
    this.saving = false;
    this.locked = false;
    this.saved = false;
    this.formError = undefined;
    this.values = undefined;
  }

  private valuesOf(ticket: CustomerTicketView): readonly TicketCustomFieldValue[] {
    return this.values ?? ticket.customFields ?? [];
  }

  private edit(ticket: CustomerTicketView): void {
    const values = this.valuesOf(ticket);
    this.inputs = Object.fromEntries(values.map((value) => [value.key, inputOf(value.value)]));
    this.errors = {};
    this.formError = undefined;
    this.saved = false;
    this.editing = true;
    this.host.requestUpdate();
    // A select is drawn with its value before its options exist: one more pass sets the stored option again (`live` reads what the control holds).
    void this.host.updateComplete.then(() => this.host.requestUpdate());
  }

  private cancel(): void {
    this.editing = false;
    this.errors = {};
    this.formError = undefined;
    this.host.requestUpdate();
  }

  private setInput(key: string, input: FieldInput): void {
    this.inputs = { ...this.inputs, [key]: input };
    if (this.errors[key] !== undefined) {
      const rest = { ...this.errors };
      delete rest[key];
      this.errors = rest;
    }
    this.host.requestUpdate();
  }

  /** What changed against the stored values, checked as the API checks it: the changes to send, or why a field is refused. */
  private changesOf(ticket: CustomerTicketView, fields: readonly CustomerEditableCustomField[]): { readonly changes: Changes; readonly errors: Record<string, MessageKey> } {
    const stored = new Map(this.valuesOf(ticket).map((value) => [value.key, value.value]));
    const changes: Changes = {};
    const errors: Record<string, MessageKey> = {};
    for (const field of fields) {
      const value = valueOf(field, this.inputs[field.key]);
      const before = stored.get(field.key);
      if (value === undefined) {
        if (field.required) errors[field.key] = 'customFields.errors.REQUIRED';
        else if (before !== undefined) changes[field.key] = null;
        continue;
      }
      const checked = checkCustomFieldValue(field, value);
      if (!checked.ok) errors[field.key] = problemKeyOf(field, checked.reason);
      else if (!same(checked.value, before)) changes[field.key] = checked.value;
    }
    return { changes, errors };
  }

  private async save(ticket: CustomerTicketView, root: ParentNode): Promise<void> {
    const api = this.host.api;
    const fields = ticket.editableCustomFields ?? [];
    if (api === undefined || this.saving) return;
    const { changes, errors } = this.changesOf(ticket, fields);
    this.errors = errors;
    this.formError = undefined;
    const first = fields.find((field) => errors[field.key] !== undefined)?.key;
    if (first !== undefined) return this.focus(root, first);
    if (Object.keys(changes).length === 0) {
      this.editing = false;
      this.host.requestUpdate();
      return;
    }
    this.saving = true;
    this.host.requestUpdate();
    try {
      const answer = await api.changeMyTicketCustomFields(ticket.id, changes);
      if (this.ticketId !== ticket.id) return;
      this.values = answer.customFields;
      this.editing = false;
      this.saved = true;
    } catch (error) {
      if (this.ticketId !== ticket.id) return;
      this.refused(error, fields, root);
    } finally {
      if (this.ticketId === ticket.id) this.saving = false;
      this.host.requestUpdate();
    }
  }

  /** A 409 closes the editor for good; the API's `customFieldErrors` go beside their fields (one not shown is said for the whole section); anything else is said once. */
  private refused(error: unknown, fields: readonly CustomerEditableCustomField[], root: ParentNode): void {
    if (error instanceof TasukeApiError && error.code === 'CUSTOM_FIELDS_NOT_EDITABLE') {
      this.locked = true;
      this.editing = false;
      this.formError = 'ticketFields.notEditable';
      return;
    }
    const refusals = error instanceof TasukeApiError ? customFieldErrorsOf(error) : undefined;
    if (refusals === undefined) {
      this.formError = errorKeyOf(error);
      return;
    }
    const byKey = new Map(fields.map((field) => [field.key, field]));
    const errors: Record<string, MessageKey> = {};
    for (const { key, reason } of refusals) {
      const field = byKey.get(key);
      if (field !== undefined) errors[key] = problemKeyOf(field, reason);
    }
    this.errors = errors;
    if (Object.keys(errors).length < refusals.length) this.formError = errorKeyOf(error);
    const first = fields.find((field) => errors[field.key] !== undefined)?.key;
    if (first !== undefined) void this.focus(root, first);
  }

  private async focus(root: ParentNode, key: string): Promise<void> {
    this.host.requestUpdate();
    await this.host.updateComplete;
    root.querySelector<HTMLElement>(`#tf-${key}`)?.focus();
  }

  /** How a stored value reads: a SELECT's option label (the one saved with it), «Sí»/«No», the text or number as written. */
  private shown(field: CustomerEditableCustomField, value: TicketCustomFieldValue | undefined): string {
    if (value === undefined) return this.host.t('ticketFields.empty');
    if (typeof value.value === 'boolean') return this.host.t(value.value ? 'customFields.yes' : 'customFields.no');
    if (Array.isArray(value.label)) return value.label.join(', ');
    if (Array.isArray(value.value)) return value.value.join(', ');
    if (field.type === 'SELECT') return value.label ?? field.options.find((option) => option.value === value.value)?.label ?? String(value.value);
    return String(value.value);
  }

  /** The section, for the request shown; `root` is the shadow root the controls live in, for focus. */
  render(ticket: CustomerTicketView, root: ParentNode): TemplateResult | typeof nothing {
    this.follow(ticket);
    const fields = ticket.editableCustomFields ?? [];
    if (fields.length === 0) return nothing;
    const t = (key: MessageKey) => this.host.t(key);
    const values = new Map(this.valuesOf(ticket).map((value) => [value.key, value]));
    const status = html`<p class="field-error" role="alert">${this.formError === undefined ? nothing : t(this.formError)}</p>
      <p class="notice" role="status">${this.saved ? t('ticketFields.saved') : nothing}</p>`;
    if (this.editing && !isClosed(ticket) && !this.locked) {
      return html`<section class="card ticket-fields" part="ticket-fields" aria-labelledby="ticket-fields-title">
        <h3 id="ticket-fields-title" class="section-title">${t('customFields.title')}</h3>
        <form novalidate part="ticket-fields-form" @submit=${(event: Event) => {
            event.preventDefault();
            void this.save(ticket, root);
          }}>
          ${fields.map((field) =>
            renderCustomField(this.host, { field, required: field.required, input: this.inputs[field.key], error: this.errors[field.key], idPrefix: 'tf', onInput: (input) => this.setInput(field.key, input) }),
          )}
          ${status}
          <div class="ticket-fields-actions">
            <button type="button" class="secondary" part="ticket-fields-cancel" ?disabled=${this.saving} @click=${() => this.cancel()}>${t('thread.cancel')}</button>
            <button type="submit" class="action" part="ticket-fields-save" aria-disabled=${this.saving ? 'true' : 'false'}>${this.saving ? t('ticketFields.saving') : t('ticketFields.save')}</button>
          </div>
        </form>
      </section>`;
    }
    const editable = !isClosed(ticket) && !this.locked;
    return html`<section class="card ticket-fields" part="ticket-fields" aria-labelledby="ticket-fields-title">
      <h3 id="ticket-fields-title" class="section-title">${t('customFields.title')}</h3>
      <dl part="ticket-fields-list">
        ${fields.map((field) => html`<div part="ticket-field ticket-field-${field.key}"><dt>${field.label}</dt><dd>${this.shown(field, values.get(field.key))}</dd></div>`)}
      </dl>
      ${status}
      ${editable ? html`<button type="button" class="secondary" part="ticket-fields-edit" @click=${() => this.edit(ticket)}>${t('ticketFields.edit')}</button>` : nothing}
    </section>`;
  }
}

export const ticketFieldsStyles = [
  customFieldStyles,
  css`
    .ticket-fields {
      display: grid;
      gap: var(--_space-3);
    }
    .ticket-fields form {
      display: grid;
      gap: var(--_space-4);
    }
    .ticket-fields dl {
      display: grid;
      gap: var(--_space-3);
      margin: 0;
    }
    .ticket-fields dt {
      color: var(--_muted);
      font-size: 0.8125rem;
      font-weight: 700;
    }
    .ticket-fields dd {
      margin: 0;
      overflow-wrap: anywhere;
    }
    .ticket-fields [role='alert']:empty,
    .ticket-fields [role='status']:empty {
      display: none;
    }
    .ticket-fields-actions {
      display: flex;
      flex-wrap: wrap;
      gap: var(--_space-2);
      justify-content: flex-end;
    }
    .ticket-fields > button {
      justify-self: start;
    }
  `,
];
