import { checkCustomFieldValue, customFieldErrorsOf, TasukeApiError } from '@tasuke/sdk';
import type { CustomerEditableCustomField, CustomerHeldFile, CustomerTicketView, CustomFieldFile, TicketCustomFieldValue } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { ReactiveController, ReactiveControllerHost, TemplateResult } from 'lit';
import { errorKeyOf } from '../api/error-copy.js';
import type { WidgetApi } from '../api/widget-api.js';
import { formatBytes } from '../format/bytes.js';
import type { Locale, MessageKey } from '../i18n/messages.js';
import { AttachmentDraft, renderAttachmentPicker } from './attachment-draft.js';
import { customFieldStyles, inputOf, problemKeyOf, renderCustomField, valueOf } from './custom-field-control.js';
import type { FieldInput } from './custom-field-control.js';
import { isFileField, maxFilesOf } from './file-field.js';
import { renderHeldFile } from './held-file.js';
import { saveFile } from './save-file.js';
import type { UnscannedDownload } from './unscanned-download.js';

/** What the section needs of the element that shows it: the API of its connection, its copy, and an update when it changes. */
export interface TicketFieldsHost extends ReactiveControllerHost {
  readonly api: WidgetApi | undefined;
  readonly language: Locale;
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
  /**
   * ADR-0143 §7: while editing, the files each FILE field keeps (the stored attachment ids, in order, listed or not: the customer view omits a file that cannot be
   * downloaded yet, and the save sends the complete list, so an unlisted one is kept, never shown and never removable), and the uploads added to it.
   */
  private kept: Record<string, readonly string[]> = {};
  private readonly drafts = new Map<string, AttachmentDraft>();
  /** Why a file could not be downloaded, by file id; cleared when it is tried again. */
  private failures = new Map<string, MessageKey>();
  private root: ParentNode | undefined;

  constructor(
    private readonly host: TicketFieldsHost,
    /** What asks before a file nobody could check is downloaded (ADR-0195 §2). */
    private readonly question: Pick<UnscannedDownload, 'start'>,
  ) {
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
    this.failures = new Map();
    this.clearDrafts();
  }

  private clearDrafts(): void {
    for (const draft of this.drafts.values()) draft.clear();
  }

  /** The uploads added to a FILE field: the field's maximum counts the files it keeps (ADR-0143 §12), and the hint states that maximum. */
  private draftOf(field: CustomerEditableCustomField): AttachmentDraft {
    let draft = this.drafts.get(field.key);
    if (draft === undefined) {
      draft = new AttachmentDraft(this.host);
      this.drafts.set(field.key, draft);
    }
    draft.configure({ maxFiles: maxFilesOf(field), accepts: field.accepts, kept: this.kept[field.key]?.length ?? 0 });
    return draft;
  }

  private valuesOf(ticket: CustomerTicketView): readonly TicketCustomFieldValue[] {
    return this.values ?? ticket.customFields ?? [];
  }

  private edit(ticket: CustomerTicketView): void {
    const values = this.valuesOf(ticket);
    const fileKeys = new Set((ticket.editableCustomFields ?? []).filter(isFileField).map((field) => field.key));
    this.inputs = Object.fromEntries(values.filter((value) => !fileKeys.has(value.key)).map((value) => [value.key, inputOf(value.value)]));
    this.kept = Object.fromEntries(values.filter((value) => fileKeys.has(value.key)).map((value) => [value.key, Array.isArray(value.value) ? value.value.filter((id): id is string => typeof id === 'string') : []]));
    this.clearDrafts();
    this.errors = {};
    this.formError = undefined;
    this.saved = false;
    this.editing = true;
    this.host.requestUpdate();
    // A select is drawn with its value before its options exist: one more pass sets the stored option again (`live` reads what the control holds).
    void this.host.updateComplete.then(() => this.host.requestUpdate());
  }

  private cancel(): void {
    this.clearDrafts();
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
      const file = isFileField(field);
      const listed = file ? [...(this.kept[field.key] ?? []), ...this.draftOf(field).attachmentIds] : [];
      const value = file ? (listed.length === 0 ? undefined : listed) : valueOf(field, this.inputs[field.key]);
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
    if (fields.some((field) => isFileField(field) && this.draftOf(field).busy)) {
      this.formError = 'attachments.busy';
      this.host.requestUpdate();
      return;
    }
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
      this.clearDrafts();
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
    root.querySelector<HTMLElement>(`#tf-${key}, #tf-${key}-attach`)?.focus();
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

  private download(ticketId: string, file: CustomFieldFile & { readonly filename: string }): void {
    this.question.start({ name: file.filename, unscannable: file.unscannable === true }, () => void this.saveDownload(ticketId, file));
  }

  /** Saves a file of a FILE field under its name, through the API; a refusal is said next to the file. */
  private async saveDownload(ticketId: string, file: CustomFieldFile & { readonly filename: string }): Promise<void> {
    const api = this.host.api;
    const root = this.root;
    if (api === undefined || root === undefined) return;
    this.failures = new Map([...this.failures].filter(([id]) => id !== file.id));
    try {
      saveFile(await api.downloadAttachment(ticketId, file.id), file.filename, root as HTMLElement | DocumentFragment);
    } catch (error) {
      this.failures = new Map([...this.failures, [file.id, errorKeyOf(error)]]);
    }
    this.host.requestUpdate();
  }

  /**
   * The files a FILE field holds as the customer reads them: a name that downloads and its size; an expired file only says so, one still being copied has no link
   * yet. Last, the ones the antivirus holds back, with what happens to them (ADR-0194 §3).
   */
  private renderFiles(
    ticket: CustomerTicketView,
    files: readonly CustomFieldFile[],
    held: readonly CustomerHeldFile[],
    remove?: { readonly field: CustomerEditableCustomField; readonly last: boolean },
  ): TemplateResult {
    const removeButtonOf = (file: CustomFieldFile | CustomerHeldFile): TemplateResult | typeof nothing =>
      remove === undefined
        ? nothing
        : html`<button
            type="button"
            class="attachment-remove"
            part="ticket-field-file-remove"
            aria-label=${this.host.t('attachments.remove', { name: file.filename ?? '' })}
            aria-disabled=${remove.last ? 'true' : 'false'}
            aria-describedby=${remove.last ? `tf-${remove.field.key}-keep` : nothing}
            @click=${() => this.removeKept(remove.field, file.id)}
          >${this.host.t('attachments.removeShort')}</button>`;
    return html`<ul class="files" part="ticket-field-files" aria-label=${this.host.t('ticketFields.files')}>
      ${files.map((file) => {
        const name = file.filename;
        const failure = this.failures.get(file.id);
        const removeButton = removeButtonOf(file);
        if (file.expired || name === null) {
          return html`<li part="ticket-field-file"><span class="file-expired" part="file-expired">${this.host.t('thread.fileExpired')}</span> ${removeButton}</li>`;
        }
        return html`<li part="ticket-field-file">
          ${file.copying === true
            ? html`<span part="file-name">${name}</span> <span class="file-size" part="file-copying">${this.host.t('ticketFields.copying')}</span>`
            : html`<button type="button" class="file-download" part="file-download" @click=${() => this.download(ticket.id, { ...file, filename: name })}>${name}</button>`}
          <span class="file-size" part="file-size">${formatBytes(file.size, this.host.language)}</span>
          ${removeButton}
          ${failure === undefined ? nothing : html`<span class="field-error" part="file-error" role="alert">${this.host.t(failure)}</span>`}
        </li>`;
      })}
      ${held.map((file) => html`<li part="ticket-field-file">${renderHeldFile(this.host, file)} ${removeButtonOf(file)}</li>`)}
    </ul>`;
  }

  /** A required field keeps its last file: it is the only one the field holds, kept or newly uploaded. */
  private keepsLast(field: CustomerEditableCustomField): boolean {
    return field.required && (this.kept[field.key]?.length ?? 0) === 1 && this.draftOf(field).attachmentIds.length === 0;
  }

  /** «Quitar» on a file kept: it leaves the field's list, not the ticket; a required field keeps its last file. */
  private removeKept(field: CustomerEditableCustomField, id: string): void {
    const kept = this.kept[field.key] ?? [];
    if (this.keepsLast(field)) return;
    this.kept = { ...this.kept, [field.key]: kept.filter((item) => item !== id) };
    this.host.requestUpdate();
  }

  /** The editor of a FILE field: the files it keeps with «Quitar», then the picker for more. */
  private renderFileEditor(ticket: CustomerTicketView, field: CustomerEditableCustomField, value: TicketCustomFieldValue | undefined): TemplateResult {
    const kept = this.kept[field.key] ?? [];
    const shown = (value?.files ?? []).filter((file) => kept.includes(file.id));
    const held = (value?.heldFiles ?? []).filter((file) => kept.includes(file.id));
    const draft = this.draftOf(field);
    const last = this.keepsLast(field);
    return html`${shown.length + held.length === 0 ? nothing : this.renderFiles(ticket, shown, held, { field, last })}
      ${last ? html`<p class="hint" id="tf-${field.key}-keep">${this.host.t('ticketFields.keepLast')}</p>` : nothing}
      ${renderAttachmentPicker(this.host, draft, `tf-${field.key}`, { field: { accepts: field.accepts } })}`;
  }

  /** A field's value in the list: its text, or for a FILE field the files it holds («Sin completar» when none). */
  private renderValue(ticket: CustomerTicketView, field: CustomerEditableCustomField, value: TicketCustomFieldValue | undefined): TemplateResult | string {
    const [files, held] = [value?.files ?? [], value?.heldFiles ?? []];
    if (!isFileField(field) || files.length + held.length === 0) return this.shown(field, value);
    return this.renderFiles(ticket, files, held);
  }

  /** The section, for the request shown; `root` is the shadow root the controls live in, for focus. */
  render(ticket: CustomerTicketView, root: ParentNode): TemplateResult | typeof nothing {
    this.follow(ticket);
    this.root = root;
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
            renderCustomField(this.host, {
              field,
              required: field.required,
              input: this.inputs[field.key],
              error: this.errors[field.key],
              idPrefix: 'tf',
              onInput: (input) => this.setInput(field.key, input),
              ...(isFileField(field) ? { picker: this.renderFileEditor(ticket, field, values.get(field.key)) } : {}),
            }),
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
        ${fields.map((field) => html`<div part="ticket-field ticket-field-${field.key}"><dt>${field.label}</dt><dd>${this.renderValue(ticket, field, values.get(field.key))}</dd></div>`)}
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
      padding: var(--_space-4);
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
