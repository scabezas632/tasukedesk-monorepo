import type { ArticleDocument, MarkdownBlock } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { LitElement, ReactiveController, TemplateResult } from 'lit';
import type { AcademyHost } from './academy-courses.js';
import { WIDE } from './academy-menu.js';
import { plainOf } from './article-view.js';
import type { ShownHeading, ShownHeadings } from './message-body.js';

/** The words of an article in a portal (ADR-0186): larger than in a product, in lines of 65 to 75 characters, with its parts told apart and an index of them beside. */
export const outlineStyles = css`
  .cover-page :is(.article-lead, .article-body) {
    max-width: 34.5em;
    font-size: 1.0625rem;
    line-height: 1.65;
  }
  .cover-page .article-lead {
    font-size: 1.1875rem;
    line-height: 1.5;
    max-width: 31em;
  }
  .cover-page .article-body {
    gap: 1.125rem;
  }
  .cover-page .article-body li + li,
  .cover-page .article-body li > :is(ul, ol) {
    margin-block-start: 0.375rem;
  }
  .cover-page .article-body :is(h3, h4, h5) {
    font-weight: 800;
    letter-spacing: -0.02em;
    text-wrap: balance;
  }
  .cover-page .article-body h3 {
    font-size: 1.4375rem;
    line-height: 1.2;
  }
  .cover-page .article-body h4 {
    font-size: 1.1875rem;
  }
  .cover-page .article-body h5 {
    font-size: 1.0625rem;
  }
  /* Nearer to what it is over than to what is before it. */
  .cover-page .article-body > * + :is(h3, h4, h5) {
    margin-block-start: 1rem;
  }
  .cover-page .article-body [id^='heading-'] {
    scroll-margin-block-start: 1.5rem;
  }
  .cover-page .reading-page:has(> .course-strip) .article-body [id^='heading-'] {
    scroll-margin-block-start: 5.5rem;
  }
  .cover-page .article-table table {
    font-size: 0.9375rem;
    line-height: 1.5;
  }
  /* The icon at its side, and what it is as the first word of what it says. */
  .cover-page .article-callout {
    position: relative;
    gap: 0.625rem;
    padding: 1.125rem 1.25rem 1.125rem 3.5rem;
    border-radius: var(--_radius-card);
  }
  .cover-page .article-callout[data-kind='WARNING'] {
    background: var(--_warning-tint);
  }
  .cover-page .article-callout[data-kind='TIP'] {
    background: var(--_tip-tint);
  }
  .cover-page .callout-mark {
    font-size: 1.0625rem;
    font-weight: 800;
  }
  .cover-page .article-callout:has(> .callout-mark + p) {
    display: block;
  }
  .cover-page .callout-mark:has(+ p),
  .cover-page .callout-mark + p {
    display: inline;
  }
  .cover-page .callout-mark:has(+ p) > span::after {
    content: '.';
  }
  .cover-page .callout-mark + p ~ * {
    margin-block-start: 0.625rem;
  }
  .cover-page .callout-mark svg {
    position: absolute;
    inset: calc(1.125rem + 0.825em - 0.6875rem) auto auto 1.25rem;
    width: 1.375rem;
    height: 1.375rem;
  }
  .cover-page [data-kind='WARNING'] > .callout-mark svg {
    color: var(--_warning-icon);
  }
  .cover-page [data-kind='TIP'] > .callout-mark svg {
    color: var(--_done);
  }
  .outline {
    display: none;
    align-content: start;
    padding: var(--_space-4) 1.25rem;
    border: 1px solid var(--_card-edge);
    border-radius: var(--_radius-card);
  }
  .outline h3 {
    padding-block-end: var(--_space-1);
    font-size: 1.0625rem;
  }
  .outline ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .outline-link {
    width: 100%;
    min-height: var(--_tap);
    padding: var(--_space-1) 0;
    border: 0;
    background: none;
    color: var(--_accent);
    font-size: 0.9375rem;
    line-height: 1.35;
    text-align: start;
    text-decoration: underline;
    text-decoration-thickness: 1px;
    text-underline-offset: 0.25em;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .outline-link:hover {
    text-decoration-thickness: 2px;
  }
  .outline-link[aria-current] {
    color: var(--_ink);
    font-weight: 800;
    text-decoration: none;
  }
  /* Under the words it would come too late. */
  @container ${WIDE} {
    .cover-page .reading-page {
      --_words: 41rem;
      --_between: clamp(2rem, 5cqi, 5rem);
      --_side: 23.25rem;
    }
    .cover-page .view.article-view.reading.with-aside:not(.with-video) {
      grid-template-columns: minmax(0, var(--_words)) minmax(18rem, var(--_side));
      justify-content: center;
      column-gap: var(--_between);
    }
    /* In line with the words over it. */
    .cover-page .reading-page:has(.with-aside:not(.with-video)) .read-foot .question {
      padding-inline: max(var(--_page-side), (100cqi - var(--_words) - var(--_between) - var(--_side)) / 2);
    }
    /* The index goes along with what is read, once the content of the course is left behind. */
    .cover-page .with-aside:not(.with-video) > .reading-aside {
      display: flex;
      flex-direction: column;
      align-self: stretch;
    }
    .reading-aside .outline {
      display: grid;
    }
    .cover-page .course-content + .outline {
      position: sticky;
      inset-block-start: 5.5rem;
    }
    .cover-page .with-aside:not(.with-video) > .reading-aside:not(:has(.course-content)) {
      position: sticky;
      inset-block-start: 1.5rem;
      align-self: start;
    }
  }
`;

/** From how many parts on an article has an index. */
const WORTH_AN_INDEX = 2;

/**
 * Where each heading of an article goes under its title: one level at a time, whatever levels were written, so that no reader misses one. Its parts, right under the title,
 * have a name to go to; a heading under them, or inside a callout or a quote, has none.
 */
export function outlineOf({ blocks }: ArticleDocument): ShownHeadings {
  const shown = new Map<MarkdownBlock, ShownHeading>();
  const over: number[] = [];
  const read = (block: ArticleDocument['blocks'][number], isInside: boolean): void => {
    if (block.type === 'callout' || block.type === 'quote') for (const child of block.children) read(child, true);
    if (block.type !== 'heading') return;
    while ((over.at(-1) ?? 0) >= block.level) over.pop();
    over.push(block.level);
    const text = plainOf(block.children);
    const level = (2 + over.length) as ShownHeading['level'];
    shown.set(block, isInside || level > 3 ? { level, text } : { level, text, id: `heading-${shown.size + 1}` });
  };
  for (const block of blocks) read(block, false);
  return shown;
}

/** «En este artículo»: its parts, which each button leads to, and the one being read. The words are those of the article, in its language. Parts `outline` and `outline-link`. */
export function renderOutline(host: AcademyHost, articleId: string, language: string | undefined, shown: ShownHeadings, watch: OutlineWatch): TemplateResult | typeof nothing {
  const listed = [...shown.values()].filter(({ id }) => id !== undefined);
  if (listed.length < WORTH_AN_INDEX) return nothing;
  const current = watch.at(articleId) ?? listed[0]?.id;
  return html`<nav class="outline" part="outline" aria-labelledby="outline-title">
    <h3 id="outline-title">${host.t('academy.inThisArticle')}</h3>
    <ol lang=${language ?? nothing}>
      ${listed.map(
        ({ id, text }) => html`<li><button type="button" class="outline-link" part="outline-link" aria-current=${id === current ? 'true' : nothing} @click=${() => watch.go(id as string)}>${text}</button></li>`,
      )}
    </ol>
  </nav>`;
}

/** How far down the window a part has to come to be the one being read, as a share of its height. */
const LINE = 0.35;

const topOf = (heading: HTMLElement): number => heading.getBoundingClientRect().top;

/** Which part of the article is being read: the one they chose, until the page moves again, or else the last one that got near the top of the window. */
export class OutlineWatch implements ReactiveController {
  private articleId: string | undefined;
  private current: string | undefined;
  /** Where the part they chose was left: the last ones of a page never get near its top. */
  private chosen: { readonly heading: HTMLElement; readonly top: number } | undefined;
  private headings: readonly HTMLElement[] = [];
  private observer: IntersectionObserver | undefined;

  constructor(private readonly host: LitElement) {
    host.addController(this);
  }

  /** The part marked in this article; `undefined` until they move. */
  at(articleId: string): string | undefined {
    if (articleId !== this.articleId) [this.articleId, this.current, this.chosen] = [articleId, undefined, undefined];
    return this.current;
  }

  /** To a part. The address is the page's: it is never written. */
  go(id: string): void {
    const heading = this.headings.find((one) => one.id === id);
    this.current = id;
    heading?.focus({ preventScroll: true });
    heading?.scrollIntoView?.({ block: 'start' });
    this.chosen = heading === undefined ? undefined : { heading, top: topOf(heading) };
    this.host.requestUpdate();
  }

  hostConnected(): void {
    this.host.requestUpdate();
  }

  hostUpdated(): void {
    const listed = this.host.renderRoot.querySelector('.outline') === null ? [] : [...this.host.renderRoot.querySelectorAll<HTMLElement>(`.article-body > [id^='heading-']`)];
    if (listed.length === this.headings.length && listed.every((heading, place) => heading === this.headings[place])) return;
    this.observer?.disconnect();
    this.headings = listed;
    if (listed.length === 0 || typeof IntersectionObserver === 'undefined') return;
    this.observer = new IntersectionObserver(() => this.move(), { rootMargin: `-${LINE * 100}% 0px 0px 0px` });
    for (const heading of listed) this.observer.observe(heading);
  }

  hostDisconnected(): void {
    this.observer?.disconnect();
    [this.observer, this.headings] = [undefined, []];
  }

  private move(): void {
    if (this.chosen !== undefined && Math.abs(topOf(this.chosen.heading) - this.chosen.top) < 2) return;
    this.chosen = undefined;
    const reached = (this.headings.filter((heading) => topOf(heading) <= window.innerHeight * LINE).at(-1) ?? this.headings[0])?.id;
    if (reached === this.current) return;
    this.current = reached;
    this.host.requestUpdate();
  }
}
