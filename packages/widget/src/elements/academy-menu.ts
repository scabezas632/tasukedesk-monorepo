import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { AcademyHost } from './academy-courses.js';
import { book, down, magnifier, menu } from './icons.js';

/**
 * How wide the academy has to be for its menu to stay beside the page: the size of the element, not of the window, since the page of the product may have a menu of its own beside it. It
 * grows with the text.
 */
export const WIDE = css`academy (width >= 52rem)`;

/** Where the page of a portal has room for two columns, and its menu for one line (ADR-0186). It counts the text, not only the window: with larger letters both take the shape of a phone. */
export const ROOMY = css`academy (width >= 60em)`;

/** Where it has not: a phone, and a tablet with larger letters. */
export const NARROW = css`academy (width < 60em)`;

export const menuStyles = css`
  /* Its size never comes from what is in it, so in a row or a grid of the page it takes the room there is. */
  :host {
    container: academy / inline-size;
    flex: 1 1 auto;
    align-self: stretch;
    justify-self: stretch;
  }
  .academy {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-4);
    padding: var(--_space-4);
  }
  .bar {
    display: flex;
    gap: var(--_space-2);
  }
  .menu-button {
    position: relative;
    flex: 1;
    justify-content: start;
    min-width: 0;
    text-align: start;
  }
  .menu-button svg {
    flex: none;
  }
  .menu-current {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .search-button {
    flex: none;
    width: 3rem;
    padding: 0;
  }
  .search-button[aria-expanded='true'] {
    background: var(--_status-tint);
    border-color: var(--_accent);
    color: var(--_accent);
  }
  /* Folded on a phone: it opens in its place, over what there is to read, and never on top of it. */
  .menu {
    display: none;
    align-content: start;
    gap: var(--_space-3);
    padding: var(--_space-4) var(--_space-2);
    border-radius: var(--_radius-card);
    background: var(--_card);
    box-shadow: var(--_elevation-flat);
  }
  .menu.open {
    display: grid;
  }
  .menu-name {
    padding-inline: var(--_space-3);
    font-family: var(--_font-heading);
    font-size: 1.0625rem;
    font-weight: 800;
    line-height: 1.3;
    overflow-wrap: anywhere;
  }
  .menu ul {
    display: grid;
    gap: 2px;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .menu-item,
  .menu-label {
    display: flex;
    align-items: center;
    gap: 0.625rem;
    width: 100%;
    min-height: var(--_tap);
    padding: var(--_space-2) var(--_space-3);
    border: 0;
    border-radius: var(--_radius-control);
    background: none;
    font-weight: 500;
    line-height: 1.35;
    text-align: start;
  }
  .menu-item {
    cursor: pointer;
  }
  .menu-item:hover {
    background: var(--_hover);
  }
  .menu-item[aria-current] {
    background: var(--_status-tint);
    color: var(--_accent);
    font-weight: 700;
  }
  .menu-label {
    color: var(--_muted);
  }
  /* Under the name of its topic, after the place of the icons. */
  .menu ul ul .menu-item {
    padding-inline-start: 2.625rem;
  }
  .menu svg {
    flex: none;
    color: var(--_muted);
  }
  .menu [aria-current] svg {
    color: inherit;
  }
  .menu-text {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .menu-count {
    flex: none;
    color: var(--_muted);
    font-size: 0.875rem;
    font-weight: 500;
  }
  .menu .note {
    padding-inline: var(--_space-3);
  }
  .page {
    container: page / inline-size;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 1.25rem;
    min-width: 0;
  }
  /* The menu has it already, open or beside the page. */
  .menu.open ~ .page > .head > .note {
    display: none;
  }
  @container ${WIDE} {
    .academy {
      grid-template-columns: 14.5rem minmax(0, 1fr);
      align-items: start;
      gap: var(--_space-5) clamp(var(--_space-5), 4cqi, 2.5rem);
    }
    .bar,
    .page > .head > .note {
      display: none;
    }
    /* It stays while the page moves, under the header a product may have fixed over it. The room around it is for the focus ring, which its own scroll would cut. */
    .menu,
    .menu.open {
      --_menu-top: calc(var(--tasuke-academy-top, 0px) + var(--_space-4));
      position: sticky;
      inset-block-start: var(--_menu-top);
      display: grid;
      gap: var(--_space-4);
      max-block-size: calc(100dvh - var(--_menu-top) - var(--_space-2));
      margin: -0.375rem;
      padding: 0.375rem;
      overflow-y: auto;
      border-radius: 0;
      background: none;
      box-shadow: none;
    }
  }
`;

/** A page of the academy, as the menu offers it. */
export interface MenuPage {
  readonly name: string;
  /** Its name where it has to be shorter. */
  readonly short?: string;
  /** Those of a topic have none: they go under it. */
  readonly icon?: TemplateResult;
  /** How many things it has. */
  readonly count?: number;
  /** A part of its own, beside `menu-item`. */
  readonly part?: string;
  /** Whether it is the one on screen. */
  readonly current: boolean;
  /** Whether what is on screen is inside of it. */
  readonly within?: boolean;
  readonly go: () => void;
}

/** What the academy has, by page (ADR-0170 §8): the home and the courses, then the topics, and then what is of the customer or of their company. */
export interface AcademyMenu {
  /** How the product calls its academy. */
  readonly name: string;
  readonly first: readonly MenuPage[];
  readonly topics: readonly MenuPage[];
  readonly last: readonly MenuPage[];
}

/** What a phone folds: the menu, and the search when there is something to search in. */
export interface MenuBar {
  /** The page on screen; none while what a search found has its place. */
  readonly current: string | undefined;
  readonly open: boolean;
  readonly toggle: () => void;
  readonly search: { readonly open: boolean; readonly toggle: () => void } | undefined;
}

/** Parts `menu-bar`, `menu-button` and `search-button`. */
export function renderMenuBar(host: AcademyHost, { current, open, toggle, search }: MenuBar): TemplateResult {
  const name = host.t('academy.menu');
  return html`<div class="bar" part="menu-bar">
    <button type="button" class="secondary menu-button" part="menu-button" aria-expanded=${open ? 'true' : 'false'} aria-controls="menu" @click=${toggle}>
      ${menu('')}<span class="menu-current">${current === undefined ? name : html`<span class="visually-hidden">${name}:</span> ${current}`}</span>${down('')}
    </button>
    ${search === undefined
      ? nothing
      : html`<button type="button" class="secondary search-button" part="search-button" aria-label=${host.t('academy.search')} aria-expanded=${search.open ? 'true' : 'false'} aria-controls="search" @click=${search.toggle}>
          ${magnifier('')}
        </button>`}
  </div>`;
}

const renderItem = ({ name, icon, count, part, current, go }: MenuPage): TemplateResult =>
  html`<li>
    <button type="button" class="menu-item" part=${part === undefined ? 'menu-item' : `menu-item ${part}`} aria-current=${current ? 'page' : nothing} @click=${go}>
      ${icon ?? nothing}<span class="menu-text">${name}</span>${count === undefined ? nothing : html` <span class="menu-count">${count}</span>`}
    </button>
  </li>`;

/** The menu, under the name of the academy, with who sees what is opened at its foot (§10). Parts `menu`, `menu-name`, `menu-item` and `note`. */
export function renderMenu(host: AcademyHost, { name, first, topics, last }: AcademyMenu, open: boolean): TemplateResult {
  return html`<nav id="menu" class=${open ? 'menu open' : 'menu'} part="menu" aria-labelledby="academy-name">
    <p id="academy-name" class="menu-name" part="menu-name">${name}</p>
    <ul>
      ${first.map(renderItem)}
      ${topics.length === 0
        ? nothing
        : html`<li>
            <p id="menu-topics" class="menu-label">${book('')}<span class="menu-text">${host.t('academy.topics')}</span></p>
            <ul aria-labelledby="menu-topics">
              ${topics.map(renderItem)}
            </ul>
          </li>`}
      ${last.map(renderItem)}
    </ul>
    <p class="note" part="note">${host.t('academy.note')}</p>
  </nav>`;
}
