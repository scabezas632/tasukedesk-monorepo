import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { AcademyHost } from './academy-courses.js';
import { chevron } from './icons.js';

export const crumbStyles = css`
  .crumbs ol {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    column-gap: var(--_space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .crumbs li {
    display: flex;
    align-items: center;
    gap: var(--_space-2);
    min-width: 0;
    min-height: var(--_tap);
    overflow-wrap: anywhere;
  }
  .crumbs .crumb {
    padding: 0;
    text-align: start;
  }
  .crumbs svg {
    flex: none;
    width: 1rem;
    height: 1rem;
    color: var(--_muted);
  }
  .crumbs [aria-current] {
    color: var(--_muted);
  }
  /* Where the academy is narrow only the nearest place shows, which is the way back. */
  @container academy (width < 52rem) {
    .crumbs li:not(.near),
    .crumbs li svg {
      display: none;
    }
  }
`;

export interface Crumbs {
  /** To the home of the academy. */
  readonly home: () => void;
  /** Where they start, when it is not the home: in a portal, the page of the menu this is in (ADR-0186). */
  readonly start?: { readonly name: string; readonly go: () => void } | undefined;
  /** The place between the home and here, which is the way back; none when the home is. `language`: that of its name, when it may not be the page's. */
  readonly place: { readonly name: string; readonly language?: string | undefined; readonly go: () => void } | undefined;
  readonly current: TemplateResult | string;
}

/** Where the customer is (ADR-0170 §8). The nearest place carries the part `back`. Parts `crumbs`, `crumb` and `back`. */
export function renderCrumbs(host: AcademyHost, { home, start = { name: host.t('academy.title'), go: home }, place, current }: Crumbs): TemplateResult {
  const link = (name: string, near: boolean, go: () => void, language?: string): TemplateResult =>
    html`<button type="button" class="quiet crumb" part=${near ? 'crumb back' : 'crumb'} lang=${language ?? nothing} @click=${go}>${name}</button>`;
  return html`<nav class="crumbs" part="crumbs" aria-label=${host.t('academy.whereYouAre')}>
    <ol>
      <li class=${place === undefined ? 'near' : ''}>${link(start.name, place === undefined, start.go)}</li>
      ${place === undefined ? nothing : html`<li class="near">${chevron('')}${link(place.name, true, place.go, place.language)}</li>`}
      <li>${chevron('')}<span aria-current="page">${current}</span></li>
    </ol>
  </nav>`;
}
