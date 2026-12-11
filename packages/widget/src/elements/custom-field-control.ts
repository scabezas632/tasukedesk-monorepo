import { MAX_CUSTOM_FIELD_TEXT } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import type { MessageKey } from '../i18n/messages.js';
import { isSearchable } from './option-search.js';

/**
 * ADR-0118 §10: one custom field as the customer fills it, in «Nueva consulta» and on their request: the same visible label with its mark, control, help and error
 * tied to the control, so both places read and behave alike.
 */

/** What a field is shown with: the customer form's field and the customer view's editable field both are one. */
export interface ShownCustomField {
  readonly key: string;
  readonly label: string;
  readonly help: string | null;
  readonly type: string;
  readonly options: readonly { readonly value: string; readonly label: string }[];
}

/**
 * What the customer has put in a field so far: the text of a TEXT, NUMBER, DATE or SELECT control, the «Sí»/«No» of a CHECKBOX, or the options checked in a
 * MULTI_SELECT (in the order of its options). Absent: untouched.
 */
export type FieldInput = string | boolean | readonly string[];

/** The copy of each reason a value is refused for, by the widget or by the API's `customFieldErrors`. */
const FIELD_PROBLEM: Readonly<Record<string, MessageKey>> = {
  REQUIRED: 'customFields.errors.REQUIRED',
  EMPTY: 'customFields.errors.REQUIRED',
  TYPE: 'customFields.errors.TYPE',
  TOO_LONG: 'customFields.errors.TOO_LONG',
  MULTILINE: 'customFields.errors.MULTILINE',
  INVALID_DATE: 'customFields.errors.INVALID_DATE',
  NOT_AN_OPTION: 'customFields.errors.NOT_AN_OPTION',
  NOT_AVAILABLE: 'customFields.errors.NOT_AVAILABLE',
};

/** The copy of a refusal; a NUMBER of the wrong type asks for a number. */
export const problemKeyOf = (field: Pick<ShownCustomField, 'type'>, reason: string): MessageKey =>
  reason === 'TYPE' && field.type === 'NUMBER' ? 'customFields.errors.NUMBER' : (FIELD_PROBLEM[reason] ?? 'customFields.errors.TYPE');

/** Whether a control holds a list: the options checked of a MULTI_SELECT. */
const isList = (input: FieldInput | number): input is readonly string[] => Array.isArray(input);

/** The value a control holds as the API types it; `undefined` while it holds nothing (an untouched field, blank text, no option chosen or checked). */
export function valueOf(field: Pick<ShownCustomField, 'type'>, input: FieldInput | undefined): unknown {
  if (input === undefined) return undefined;
  if (field.type === 'CHECKBOX') return typeof input === 'boolean' ? input : undefined;
  if (field.type === 'MULTI_SELECT') return isList(input) && input.length > 0 ? [...input] : undefined;
  if (typeof input !== 'string' || input.trim() === '') return undefined;
  return field.type === 'NUMBER' ? Number(input.trim()) : input;
}

/** What a control shows for a stored value: its text, the answer of a CHECKBOX, or the options of a MULTI_SELECT. */
export const inputOf = (value: string | number | boolean | readonly string[]): FieldInput => (typeof value === 'boolean' ? value : isList(value) ? [...value] : String(value));

/** The options of a MULTI_SELECT checked after one is toggled, in the order of its options. */
const toggled = (field: ShownCustomField, input: FieldInput | undefined, value: string, checked: boolean): readonly string[] => {
  const before = Array.isArray(input) ? input : [];
  return field.options.map((option) => option.value).filter((option) => (option === value ? checked : before.includes(option)));
};

export const customFieldStyles = css`
  .field .required {
    color: var(--_muted);
    font-size: 0.8125rem;
    font-weight: 400;
  }
  .field select {
    width: 100%;
    min-height: var(--_tap);
    padding: var(--_space-2) var(--_space-3);
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
    background: var(--_surface);
    color: var(--_ink);
    font-family: inherit;
    font-size: 1rem;
  }
  /* A SELECT with more than 10 options: a combobox whose list opens under it. */
  .search {
    position: relative;
  }
  .search-list {
    position: absolute;
    z-index: 1;
    inset-inline: 0;
    top: calc(100% + var(--_space-1));
    max-height: 15rem;
    overflow-y: auto;
    margin: 0;
    padding: var(--_space-1) 0;
    list-style: none;
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
    background: var(--_surface);
    color: var(--_ink);
    box-shadow: var(--_elevation-raised);
  }
  .search-list[hidden] {
    display: none;
  }
  .search-list [role='option'] {
    padding: var(--_space-2) var(--_space-3);
    cursor: pointer;
  }
  .search-list [role='option'].chosen {
    font-weight: 700;
  }
  .search-list [role='option'][aria-selected='true'],
  .search-list [role='option']:hover {
    background: color-mix(in srgb, var(--_accent) 14%, var(--_surface));
  }
  .search-empty {
    margin: 0;
    color: var(--_muted);
    font-size: 0.8125rem;
  }
  /* A CHECKBOX field (two radios) and a MULTI_SELECT (a checkbox per option): a group under its legend, written like a label. */
  fieldset.field {
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  fieldset.field legend {
    padding: 0;
    font-weight: 700;
    font-size: 0.875rem;
  }
  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: var(--_space-4);
  }
  .choices label {
    display: inline-flex;
    align-items: center;
    gap: var(--_space-2);
    min-height: var(--_tap);
    font-weight: 400;
    font-size: 1rem;
  }
  .field .choices input {
    width: 1.25rem;
    height: 1.25rem;
    min-height: 0;
    margin: 0;
    padding: 0;
    accent-color: var(--_accent);
  }
`;

export interface CustomFieldControl {
  readonly field: ShownCustomField;
  readonly required: boolean;
  readonly input: FieldInput | undefined;
  readonly error: MessageKey | undefined;
  /** Prefix of the ids, so two forms on one page never share one: the control is `<prefix>-<key>`. */
  readonly idPrefix: string;
  readonly onInput: (input: FieldInput) => void;
  /** A FILE field's picker and list (ADR-0143 §12), drawn by the view that holds its uploads; the field is a group under its label. */
  readonly picker?: TemplateResult;
}

/**
 * One custom field: its visible label with «(obligatorio)» or «(opcional)», its control, its help and its error, the last two tied to the control by
 * `aria-describedby`. A CHECKBOX asks «Sí» or «No», so not answering stays possible; a MULTI_SELECT is a group of checkboxes, one per option, the first with the
 * control's id. A SELECT with more than 10 options is a searchable combobox (`option-search.ts`). Parts: `custom-field`, `custom-field-<key>` and
 * `custom-field-input`. A FILE field is a group under its label (ADR-0143 §12) holding the picker the view gives.
 */
export function renderCustomField(host: { t(key: MessageKey): string }, control: CustomFieldControl): TemplateResult {
  const { field, required, input, error } = control;
  const id = `${control.idPrefix}-${field.key}`;
  const describedBy = `${field.help === null ? '' : `${id}-hint `}${id}-error`;
  const invalid = error === undefined ? 'false' : 'true';
  const mark = required ? html` <span class="required">${host.t('customFields.required')}</span>` : html` <span class="optional">${host.t('newTicket.optional')}</span>`;
  const parts = `custom-field custom-field-${field.key}`;
  const help = field.help === null ? nothing : html`<p class="hint" id="${id}-hint">${field.help}</p>`;
  const errorLine = html`<p class="field-error" id="${id}-error">${error === undefined ? nothing : host.t(error)}</p>`;
  if (field.type === 'CHECKBOX') {
    const choice = (value: boolean, suffix: string, label: MessageKey) =>
      html`<label
        ><input
          type="radio"
          id=${suffix === '' ? id : `${id}-${suffix}`}
          name=${id}
          part="custom-field-input"
          ?required=${required}
          aria-describedby=${describedBy}
          aria-invalid=${invalid}
          .checked=${live(input === value)}
          @change=${() => control.onInput(value)}
        />${host.t(label)}</label
      >`;
    return html`<fieldset class="field" part=${parts}>
      <legend>${field.label}${mark}</legend>
      <div class="choices">${choice(true, '', 'customFields.yes')}${choice(false, 'no', 'customFields.no')}</div>
      ${help}${errorLine}
    </fieldset>`;
  }
  if (field.type === 'FILE') {
    return html`<fieldset class="field" part=${parts}>
      <legend>${field.label}${mark}</legend>
      ${control.picker ?? nothing}${help}${errorLine}
    </fieldset>`;
  }
  if (field.type === 'MULTI_SELECT') {
    const checked = Array.isArray(input) ? input : [];
    const box = (option: { readonly value: string; readonly label: string }, index: number) =>
      html`<label
        ><input
          type="checkbox"
          id=${index === 0 ? id : `${id}-${index}`}
          name=${id}
          value=${option.value}
          part="custom-field-input"
          aria-describedby=${describedBy}
          aria-invalid=${invalid}
          .checked=${live(checked.includes(option.value))}
          @change=${(event: Event) => control.onInput(toggled(field, input, option.value, (event.target as HTMLInputElement).checked))}
        />${option.label}</label
      >`;
    return html`<fieldset class="field" part=${parts}>
      <legend>${field.label}${mark}</legend>
      <div class="choices">${field.options.map(box)}</div>
      ${help}${errorLine}
    </fieldset>`;
  }
  const text = typeof input === 'string' ? input : '';
  const onInput = (event: Event) => control.onInput((event.target as HTMLInputElement | HTMLSelectElement).value);
  const element = isSearchable(field)
    ? html`<tasuke-option-search
        .inputId=${id}
        .options=${field.options}
        .value=${text}
        .required=${required}
        .describedBy=${describedBy}
        .invalid=${error !== undefined}
        .placeholder=${host.t('customFields.searchOption')}
        .noResults=${host.t('customFields.noMatchingOption')}
        .onPick=${(value: string) => control.onInput(value)}
      ></tasuke-option-search>`
    : field.type === 'SELECT'
      ? html`<select id=${id} part="custom-field-input" ?required=${required} aria-describedby=${describedBy} aria-invalid=${invalid} .value=${live(text)} @change=${onInput}>
          <option value="" ?selected=${text === ''}>${host.t('customFields.chooseOption')}</option>
          ${field.options.map((option) => html`<option value=${option.value} ?selected=${text === option.value}>${option.label}</option>`)}
        </select>`
      : html`<input
          id=${id}
          part="custom-field-input"
          type=${field.type === 'NUMBER' ? 'number' : field.type === 'DATE' ? 'date' : 'text'}
          step=${field.type === 'NUMBER' ? 'any' : nothing}
          inputmode=${field.type === 'NUMBER' ? 'decimal' : nothing}
          maxlength=${field.type === 'TEXT' ? MAX_CUSTOM_FIELD_TEXT : nothing}
          autocomplete="off"
          ?required=${required}
          aria-describedby=${describedBy}
          aria-invalid=${invalid}
          .value=${live(text)}
          @input=${onInput}
        />`;
  return html`<div class="field" part=${parts}>
    <label for=${id}>${field.label}${mark}</label>
    ${element}${help}${errorLine}
  </div>`;
}
