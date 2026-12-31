import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { AcademyHost } from './academy-courses.js';
import { NARROW } from './academy-menu.js';
import type { MenuPage } from './academy-menu.js';
import { steps } from './icons.js';

/** The id of the steps that the bar of a lesson opens. */
const SHEET = 'steps-sheet';

/** The portal where it is narrow (ADR-0186): one line over what is read and one under it. */
export const phoneStyles = css`
  .page-tabs,
  .steps-button,
  .steps-sheet,
  .cover-page .note-over {
    display: none;
  }
  @container ${NARROW} {
    /* What the menu keeps besides its pages opens over the page, and pushes nothing. */
    .cover-top {
      position: relative;
      z-index: 3;
    }
    .cover-menu nav {
      display: none;
    }
    .cover-menu.open {
      position: absolute;
      inset: calc(100% - var(--_space-1)) var(--_cover-side) auto auto;
      max-width: calc(100% - 2 * var(--_cover-side));
      box-sizing: border-box;
      padding: var(--_space-2) var(--_space-3);
      border: 1px solid var(--_card-edge);
      border-radius: var(--_radius-card);
      background: var(--_surface);
      color: var(--_ink);
      box-shadow: var(--_elevation-raised);
    }
    .cover-menu.open :focus-visible {
      outline-color: currentColor;
    }
    .cover-brand {
      padding-block: var(--_space-1);
    }
    .page-tabs {
      position: sticky;
      inset-block-end: 0;
      z-index: 2;
      flex: none;
      display: flex;
      justify-content: center;
      padding-block-end: env(safe-area-inset-bottom, 0px);
      border-block-start: 1px solid var(--_card-edge);
      background: var(--_surface);
    }
    .page-tabs ul {
      display: flex;
      flex: 0 1 40rem;
      min-width: 0;
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .page-tabs li {
      flex: 1 1 0;
      min-width: 0;
    }
    .page-tab {
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 0.1875rem;
      width: 100%;
      min-height: 3.75rem;
      padding: var(--_space-1);
      border: 0;
      background: none;
      color: var(--_ink);
      font-size: 0.8125rem;
      font-weight: 600;
      line-height: 1.15;
      text-align: center;
      cursor: pointer;
    }
    .page-tab svg {
      flex: none;
      width: 1.375rem;
      height: 1.375rem;
    }
    .page-tab[aria-current] {
      color: var(--_accent);
      font-weight: 800;
      box-shadow: inset 0 3px 0 currentColor;
    }
    .page-tab:focus-visible {
      outline-offset: -3px;
    }
    /* What takes the focus is never left behind the bar. */
    .cover-page :is(a, button, input, [tabindex]) {
      scroll-margin-block-end: 5rem;
    }
    /* A lesson has its own bars: where it is in its course over it, and what goes on under it. */
    .in-lesson > .cover-top {
      display: none;
    }
    .cover-page .course-strip {
      display: grid;
      grid-template-columns: minmax(var(--_tap), 1fr) auto minmax(var(--_tap), 1fr);
      gap: var(--_space-2);
      min-height: 3.5rem;
      padding: 0 var(--_page-side) 4px;
      border: 0;
      background: var(--_header-bg);
      color: var(--_header-ink);
    }
    .course-strip > :focus-visible,
    .course-strip nav :focus-visible {
      outline-color: var(--_header-ink);
    }
    .course-strip .strip-course {
      min-width: var(--_tap);
      margin-inline-start: calc(-1 * var(--_space-2));
      padding-inline-start: var(--_space-2);
    }
    .course-strip .step-count {
      font-weight: 700;
    }
    .course-strip progress,
    .course-strip progress::-webkit-progress-bar {
      background: color-mix(in srgb, var(--_header-ink) 30%, var(--_header-bg));
    }
    .course-strip progress {
      position: absolute;
      inset: auto 0 0;
      display: block;
      inline-size: 100%;
      block-size: 4px;
      border-radius: 0;
    }
    .course-strip progress::-webkit-progress-value {
      border-radius: 0;
      background: var(--_product-highlight, var(--_header-ink));
    }
    .course-strip progress::-moz-progress-bar {
      border-radius: 0;
      background: var(--_product-highlight, var(--_header-ink));
    }
    .steps-button {
      display: inline-flex;
      align-items: center;
      justify-self: end;
      gap: var(--_space-1);
      min-width: var(--_tap);
      min-height: var(--_tap);
      margin-inline-end: calc(-1 * var(--_space-2));
      padding: 0 var(--_space-2);
      border: 0;
      background: none;
      font-size: 1rem;
      font-weight: 700;
      cursor: pointer;
    }
    .steps-sheet {
      position: absolute;
      inset: 100% 0 auto;
      display: grid;
      grid-template-rows: 1fr auto;
      block-size: calc(100dvh - 100%);
      box-sizing: border-box;
      padding: var(--_space-3) calc(var(--_page-side) - var(--_space-3)) 0;
      background: var(--_surface);
      color: var(--_ink);
      overflow-y: auto;
      overscroll-behavior: contain;
    }
    .steps-tools {
      position: sticky;
      inset-block-end: 0;
      display: flex;
      justify-content: center;
      margin-block-start: var(--_space-3);
      padding-block: var(--_space-2) max(var(--_space-2), env(safe-area-inset-bottom, 0px));
      border-block-start: 1px solid var(--_card-edge);
      background: var(--_surface);
    }
    /* The foot has only what goes on: who sees it is said over the article, before anybody completes it. */
    .cover-page .read-actions #complete-note {
      display: none;
    }
    .cover-page .notes > .note {
      display: inline;
    }
    .cover-page .reading .article-lead {
      font-size: 1.0625rem;
      line-height: 1.45;
    }
    /* An exam too, with the way back in it. */
    .in-lesson .exam-view:has(.exam-form) > .crumbs {
      position: sticky;
      inset-block-start: 0;
      z-index: 2;
      display: grid;
      align-content: center;
      min-height: 3.5rem;
      margin: calc(-1 * clamp(1.25rem, 5cqi, 3rem)) calc(-1 * var(--_page-side)) 0;
      padding-inline: var(--_page-side);
      background: var(--_header-bg);
      color: var(--_header-ink);
    }
    .in-lesson .exam-view:has(.exam-form) > .crumbs :is(.crumb, [aria-current], svg) {
      color: inherit;
    }
    .in-lesson .exam-view:has(.exam-form) .near .crumb {
      display: inline-flex;
      align-items: center;
      gap: var(--_space-3);
    }
    .in-lesson .exam-view:has(.exam-form) .near .crumb::before {
      flex: none;
      inline-size: 0.5rem;
      block-size: 0.5rem;
      border: solid currentColor;
      border-width: 0 0 2px 2px;
      transform: rotate(45deg);
      content: '';
    }
    .in-lesson .exam-view:has(.exam-form) > .crumbs :focus-visible {
      outline-color: currentColor;
    }
    .cover-page .read-actions {
      padding-block: 0.625rem max(0.625rem, env(safe-area-inset-bottom, 0px));
    }
    .cover-page .read-actions .action svg {
      flex: none;
    }
  }
  /* Room for the bars, not for the words: the icon says each of them, and its name stays for who listens. */
  @container academy (width < 34em) {
    .course-strip .strip-course span {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
  @container academy (width < 22em) {
    .cover-button .label {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
  }
  @container academy (width < 20em) {
    .page-tab:not([aria-current]) .page-name,
    .steps-button .label {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
    }
    .page-tabs li:has([aria-current]) {
      flex-grow: 2;
    }
  }
  /* In one column the content of the course would come after the words, and the bar has it. */
  @container academy (width < 52rem) {
    .cover-page .reading-aside > .course-content {
      display: none;
    }
  }
`;

/** The pages of the menu at the foot of the window, where a thumb is. With only one of them there is nowhere to go. Parts `page-tabs` and `page-tab`. */
export const renderPageTabs = (name: string, pages: readonly MenuPage[]): TemplateResult | typeof nothing =>
  pages.length < 2
    ? nothing
    : html`<nav class="page-tabs" part="page-tabs" aria-label=${name}>
        <ul>
          ${pages.map(
            ({ name: page, short = page, icon, current, within = false, go }) =>
              html`<li>
                <button type="button" class="page-tab" part="page-tab" aria-current=${current ? 'page' : within ? 'true' : nothing} @click=${go}>${icon ?? nothing}<span class="page-name">${short}</span></button>
              </li>`,
          )}
        </ul>
      </nav>`;

export interface StepsSheet {
  readonly open: boolean;
  /** `back`: the focus goes to the button again. */
  readonly toggle: () => void;
  readonly content: () => TemplateResult;
}

/** The steps of the course over the lesson, and with them the size of the text, whose place in the header is not there. Parts `steps-button` and `steps-sheet`. */
export const renderSteps = (host: AcademyHost, { open, toggle, content }: StepsSheet, textSize: () => TemplateResult): TemplateResult =>
  html`<button type="button" class="steps-button" part="steps-button" aria-expanded=${open ? 'true' : 'false'} aria-controls=${open ? SHEET : nothing} @click=${toggle}>${steps('')}<span class="label">${host.t('academy.steps')}</span></button>
    ${open ? html`<div id=${SHEET} class="steps-sheet" part="steps-sheet">${content()}<div class="steps-tools">${textSize()}</div></div>` : nothing}`;
