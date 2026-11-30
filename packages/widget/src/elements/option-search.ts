import { html, LitElement, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';

/**
 * A SELECT custom field with many options (a HOST list of projects may carry up to 200) is a searchable combobox instead of a native `<select>`: the customer
 * types part of an option's name, case and accents aside, and picks it from the list (ARIA combobox pattern with a listbox).
 */

export interface SearchOption {
  readonly value: string;
  readonly label: string;
}

/** A SELECT with more options than this is searched; up to this many stay a native `<select>`. */
export const SEARCHABLE_FROM = 10;

export const isSearchable = (field: { readonly type: string; readonly options: readonly SearchOption[] }): boolean =>
  field.type === 'SELECT' && field.options.length > SEARCHABLE_FROM;

/** A text as the search compares it: no accents (NFD without combining marks), lower case. */
export const foldText = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The options whose label holds the text, in their order; every option for a blank text. */
export function matchingOptions<T extends SearchOption>(options: readonly T[], query: string): readonly T[] {
  const folded = foldText(query.trim());
  if (folded === '') return options;
  return options.filter((option) => foldText(option.label).includes(folded));
}

/**
 * The combobox, rendered in the light DOM of the element that uses it (no shadow root of its own), so the `label for`, `aria-describedby` and
 * `aria-activedescendant` ids and the host's styles reach it. It reports only a chosen option's value, or `''` when an optional field is left blank.
 */
export class TasukeOptionSearch extends LitElement {
  static override properties = {
    inputId: { attribute: false },
    options: { attribute: false },
    value: { attribute: false },
    required: { attribute: false },
    describedBy: { attribute: false },
    invalid: { attribute: false },
    placeholder: { attribute: false },
    noResults: { attribute: false },
    query: { state: true },
    active: { state: true },
  };

  declare inputId: string;
  declare options: readonly SearchOption[];
  /** The value chosen; `''` for none. */
  declare value: string;
  declare required: boolean;
  declare describedBy: string;
  declare invalid: boolean;
  declare placeholder: string;
  declare noResults: string;
  /** Called with the value of the option chosen, or `''` when an optional field is cleared. */
  onPick: (value: string) => void = () => undefined;
  /** The text being typed while the list is open; `undefined` while it is closed (the input shows the label chosen). */
  declare private query: string | undefined;
  /** The index, among the options shown, of the one the arrows are on; -1 for none. */
  declare private active: number;

  constructor() {
    super();
    this.inputId = '';
    this.options = [];
    this.value = '';
    this.required = false;
    this.describedBy = '';
    this.invalid = false;
    this.placeholder = '';
    this.noResults = '';
    this.query = undefined;
    this.active = -1;
  }

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  private get chosenLabel(): string {
    return this.options.find((option) => option.value === this.value)?.label ?? '';
  }

  private get shown(): readonly SearchOption[] {
    return this.query === undefined ? [] : matchingOptions(this.options, this.query);
  }

  private open(query: string): void {
    this.query = query;
    // Typing moves no option (the arrows do); opening on a blank text starts at the option chosen.
    this.active = query.trim() === '' ? matchingOptions(this.options, query).findIndex((option) => option.value === this.value) : -1;
  }

  private close(): void {
    this.query = undefined;
    this.active = -1;
  }

  private pick(option: SearchOption): void {
    this.close();
    if (option.value !== this.value) this.onPick(option.value);
    else this.requestUpdate();
  }

  /** Leaving the field: a blank text clears an optional field; a text that names exactly one option by its label picks it; anything else keeps the option chosen. */
  private settle(): void {
    const query = this.query;
    if (query === undefined) return;
    const folded = foldText(query.trim());
    const named = folded === '' ? undefined : this.options.filter((option) => foldText(option.label) === folded);
    this.close();
    if (folded === '' && !this.required && this.value !== '') this.onPick('');
    else if (named?.length === 1 && named[0] !== undefined) this.pick(named[0]);
  }

  private onKeyDown(event: KeyboardEvent): void {
    const shown = this.shown;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        if (this.query === undefined) {
          this.open('');
          return;
        }
        if (shown.length === 0) return;
        const step = event.key === 'ArrowDown' ? 1 : -1;
        this.active = this.active < 0 ? (step === 1 ? 0 : shown.length - 1) : (this.active + step + shown.length) % shown.length;
        return;
      }
      case 'Enter': {
        if (this.query === undefined) return; // closed: the form behaves as with any input
        event.preventDefault();
        const option = shown.length === 1 ? shown[0] : shown[this.active]; // a single match needs no arrow
        if (option !== undefined) this.pick(option);
        return;
      }
      case 'Escape': {
        if (this.query === undefined) return;
        // Closes the list only: the launcher's dialog stays open.
        event.preventDefault();
        event.stopPropagation();
        this.close();
        return;
      }
      default:
        return;
    }
  }

  protected override render(): TemplateResult {
    const id = this.inputId;
    const listId = `${id}-listbox`;
    const expanded = this.query !== undefined;
    const shown = this.shown;
    const activeId = expanded && this.active >= 0 && this.active < shown.length ? `${id}-option-${String(this.active)}` : undefined;
    return html`<div class="search">
      <input
        id=${id}
        part="custom-field-input"
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded=${expanded ? 'true' : 'false'}
        aria-controls=${listId}
        aria-activedescendant=${activeId ?? nothing}
        aria-describedby=${this.describedBy}
        aria-invalid=${this.invalid ? 'true' : 'false'}
        autocomplete="off"
        placeholder=${this.placeholder}
        ?required=${this.required}
        .value=${live(this.query ?? this.chosenLabel)}
        @input=${(event: Event) => this.open((event.target as HTMLInputElement).value)}
        @click=${() => {
          if (this.query === undefined) this.open('');
        }}
        @keydown=${(event: KeyboardEvent) => this.onKeyDown(event)}
        @blur=${() => this.settle()}
      />
      <ul class="search-list" id=${listId} role="listbox" part="custom-field-options" ?hidden=${!expanded || shown.length === 0}>
        ${shown.map(
          (option, index) =>
            html`<li
              id=${`${id}-option-${String(index)}`}
              role="option"
              part="custom-field-option"
              aria-selected=${index === this.active ? 'true' : 'false'}
              class=${option.value === this.value ? 'chosen' : ''}
              @mousedown=${(event: Event) => event.preventDefault()}
              @click=${() => this.pick(option)}
            >
              ${option.label}
            </li>`,
        )}
      </ul>
      ${expanded && shown.length === 0 ? html`<p class="search-empty" part="custom-field-no-results" role="status">${this.noResults}</p>` : nothing}
    </div>`;
  }
}

customElements.define('tasuke-option-search', TasukeOptionSearch);
