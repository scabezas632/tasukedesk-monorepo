import type { FoundArticle, FoundCourse } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { WIDE } from './academy-menu.js';
import type { AcademyHost } from './academy-courses.js';
import { renderExcerpt } from './academy-found.js';
import type { OpenFound } from './academy-found.js';
import type { Read } from './academy-read.js';
import { renderTitles } from './academy-topic.js';
import { close, magnifier } from './icons.js';
import { renderState } from './state-view.js';

/** `MAX_ACADEMY_SEARCH` of the contracts. */
const MAX_WORDS = 200;

export const searchStyles = css`
  /* On a phone it is behind its button, and in the pages of the customer and of their company at any width: nothing of what those have is searched. */
  .search {
    display: none;
  }
  .search.open {
    display: block;
  }
  @container ${WIDE} {
    .search:not(.aside) {
      display: block;
    }
  }
  .search-box {
    display: flex;
    align-items: center;
    position: relative;
  }
  .search-box > svg {
    position: absolute;
    inset-inline-start: 0.875rem;
    color: var(--_muted);
    pointer-events: none;
  }
  .search input {
    flex: 1;
    min-width: 0;
    min-height: 3rem;
    padding: var(--_space-2) 3rem var(--_space-2) 2.875rem;
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
    background: var(--_surface);
    font-size: 1rem;
    line-height: 1.5;
  }
  .search input::placeholder {
    color: var(--_muted);
    opacity: 1;
  }
  .search input:placeholder-shown {
    text-overflow: ellipsis;
  }
  .search input:focus-visible {
    outline-offset: 0;
    border-color: var(--_accent);
  }
  /* The academy has a button of its own, with words, where the browser would put another. */
  .search input::-webkit-search-cancel-button {
    display: none;
  }
  .clear {
    position: absolute;
    inset-inline-end: 0;
    display: grid;
    place-items: center;
    width: var(--_tap);
    height: var(--_tap);
    border: 0;
    border-radius: var(--_radius-control);
    background: none;
    color: var(--_muted);
    cursor: pointer;
  }
  .clear:hover {
    color: var(--_ink);
  }
  /* Beside the words, so that nothing under the field moves while it looks. */
  .search .found {
    position: absolute;
    inset-inline-end: var(--_tap);
    padding-inline-start: var(--_space-2);
    background: var(--_surface);
    pointer-events: none;
  }
  .excerpt {
    max-width: 70ch;
    color: var(--_muted);
    overflow-wrap: anywhere;
  }
  .excerpt strong {
    color: var(--_ink);
    font-weight: 700;
  }
`;

/** What the words found. They are those it was searched with: the field may say others already. */
export interface Found {
  readonly words: string;
  readonly items: readonly FoundArticle[];
  /** In a portal (ADR-0187): the courses that have the words. */
  readonly courses?: readonly FoundCourse[];
  /** In a portal, when it found nothing: what each word finds by itself. */
  readonly apart?: readonly Found[];
}

/** What a search has to show in place of the page: nothing while it is looking for the first time. */
export type Answered = Exclude<Read<Found>, { readonly kind: 'loading' }>;
export const answeredOf = (results: Read<Found> | undefined): Answered | undefined => (results === undefined || results.kind === 'loading' ? undefined : results);

/** The search as it is, and what can be done with it. */
export interface SearchField {
  readonly words: string;
  readonly results: Read<Found> | undefined;
  /** On a phone, whether its button was pressed. */
  readonly open: boolean;
  /** The page on screen has nothing of what it searches in. */
  readonly aside: boolean;
  /** What the field says while it is empty. */
  readonly hint: AcademyKey;
  readonly write: (words: string) => void;
  /** Enter: it is searched for at once. */
  readonly submit: () => void;
  readonly clear: () => void;
}

/** «2 artículos con «correo»», or that there are none. A portal counts the courses with them, and says with the words that there is nothing too. */
export function foundTitle(host: AcademyHost, { words, items, courses, apart }: Found): string {
  if (apart !== undefined) return host.t('academy.noneWith', { words });
  if (courses !== undefined) {
    const count = courses.length + items.length;
    return count === 1 ? host.t('academy.foundResult', { words }) : host.t('academy.foundResults', { count: String(count), words });
  }
  if (items.length === 0) return host.t('academy.noneTitle');
  return items.length === 1 ? host.t('academy.foundOne', { words }) : host.t('academy.foundMany', { count: String(items.length), words });
}

/**
 * The field, the same one in every page, with what the search is doing said in it. Once it answered the page says it by itself, so there it is only said to assistive technology. Parts `search`,
 * `search-field`, `found` and `clear-search`.
 */
export function renderSearch(host: AcademyHost, { words, results, open, aside, hint, write, submit, clear }: SearchField): TemplateResult {
  const said = (): string | typeof nothing => {
    if (results === undefined || results.kind === 'error') return nothing;
    if (results.kind === 'loading') return host.t('academy.searching');
    return foundTitle(host, results.value);
  };
  const press = (event: Event): void => {
    event.preventDefault();
    submit();
  };
  return html`<form id="search" class=${['search', open && 'open', aside && 'aside'].filter(Boolean).join(' ')} part="search" role="search" @submit=${press}>
    <label class="visually-hidden" for="search-words">${host.t('academy.search')}</label>
    <div class="search-box">
      ${magnifier('')}
      <input
        id="search-words"
        part="search-field"
        type="search"
        autocomplete="off"
        maxlength=${MAX_WORDS}
        placeholder=${host.t(hint)}
        .value=${live(words)}
        @input=${(event: Event) => write((event.target as HTMLInputElement).value)}
      />
      <p class=${results?.kind === 'loading' ? 'found' : 'visually-hidden'} part="found" role="status">${said()}</p>
      ${words === '' ? nothing : html`<button type="button" class="clear" part="clear-search" aria-label=${host.t('academy.clearSearch')} @click=${clear}>${close('')}</button>`}
    </div>
  </form>`;
}

/** What was found, in place of the page. Parts `results` and `excerpt`, or `state`. */
export function renderFound(host: AcademyHost, results: Answered, { open, retry }: { readonly open: OpenFound; readonly retry: () => void }): TemplateResult {
  if (results.kind === 'error') return renderState<AcademyKey>(host, { kind: 'error', textKey: results.reason, retry });
  const { items } = results.value;
  if (items.length === 0) return renderState<AcademyKey>(host, { kind: 'empty', titleKey: 'academy.noneTitle', textKey: 'academy.noneText', pose: 'searching' });
  return html`<section class="card titles" part="results" aria-label=${foundTitle(host, results.value)}>
    ${renderTitles(host, items, open, (article) => renderExcerpt(host, article))}
  </section>`;
}
