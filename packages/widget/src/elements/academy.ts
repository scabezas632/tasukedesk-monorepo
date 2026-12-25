import { TasukeApiError } from '@tasuke/sdk';
import type { Academy, AcademySection, AcademySectionSummary, AcademyTopic, OfferedArticle } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { PropertyValues, TemplateResult } from 'lit';
import { cache } from 'lit/directives/cache.js';
import { live } from 'lit/directives/live.js';
import { readAcademy, readSection, searchArticles } from '../api/academy-api.js';
import { errorKeyOf } from '../api/error-copy.js';
import type { WidgetApi } from '../api/widget-api.js';
import { translateAcademy } from '../i18n/academy-messages.js';
import type { AcademyMessageKey } from '../i18n/academy-messages.js';
import type { MessageKey } from '../i18n/messages.js';
import { theme } from '../theme/theme.js';
import { ArticleReader } from './article-reader.js';
import type { ArticleReadDetail, OpenArticle } from './article-reader.js';
import { articleStyles, renderArticleCard, renderArticleList } from './article-view.js';
import { check, magnifier } from './icons.js';
import { markdownStyles } from './message-body.js';
import { renderState } from './state-view.js';
import { TasukeElement } from './tasuke-element.js';

/** The parameter of the page's address that opens an article: how a link an agent sends arrives (ADR-0170 §8). */
const ARTICLE_PARAMETER = 'tasuke-article';
/** How long the customer stops writing before the words are searched for. */
const PAUSE_MS = 300;
/** Fewer letters find anything. */
const MIN_WORDS = 2;
/** `MAX_ACADEMY_SEARCH` of the contracts. */
const MAX_WORDS = 200;
/** What says which academy this is; the token only says whose. */
const ACADEMY = ['apiUrl', 'productKey', 'groupKey'] as const;

type Key = MessageKey | AcademyMessageKey;

/** Something the API answers, as it is now. */
type Read<T> = { readonly kind: 'loading' } | { readonly kind: 'error'; readonly reason: Key } | { readonly kind: 'ready'; readonly value: T };

const LOADING = { kind: 'loading' } as const;

const reasonOf = (error: unknown): Key => (error instanceof TasukeApiError && error.code === 'ACADEMY_SECTION_NOT_FOUND' ? 'academy.sectionGone' : errorKeyOf(error));

const settled = <T>(answer: Promise<T>): Promise<Read<T>> =>
  answer.then(
    (value): Read<T> => ({ kind: 'ready', value }),
    (error: unknown): Read<T> => ({ kind: 'error', reason: reasonOf(error) }),
  );

/** The section open in place of the home: its name is known from there. */
interface OpenSection extends Pick<AcademySection, 'id' | 'label'> {
  readonly content: Read<AcademySection>;
}

/** Where the customer is. A section lies over the home, and an article over either. */
interface Place {
  readonly kind: 'home' | 'section' | 'article';
  readonly id: string;
}

const DEPTH: Readonly<Record<Place['kind'], number>> = { home: 0, section: 1, article: 2 };

/** The topics of a section, which the API lists each before those inside it, by branch. */
const branchesOf = (topics: readonly AcademyTopic[]): AcademyTopic[][] =>
  topics.reduce<AcademyTopic[][]>((branches, topic) => {
    const branch = branches.at(-1);
    if (topic.depth === 1 || branch === undefined) branches.push([topic]);
    else branch.push(topic);
    return branches;
  }, []);

/**
 * The academy of a product, or of a group of them (ADR-0170 §8), in a page of the product: its published articles by section (a first-level topic, or an alias of the group),
 * a search, and each article with «¿Te sirvió?».
 *
 * `article-id` is the article open, whoever opened it: the customer (it is reflected), the page, or `?tasuke-article=<id>` in the page's address, read once. The page takes it
 * off to go back. The element never writes the page's address: a page with a router does, from `tasuke:article-opened` and `tasuke:article-closed` ({ articleId }), which
 * say every change. The words the customer searches for go to the search alone: never into an address, an attribute or an event.
 *
 * Parts: `header`, `note`, `search`, `search-field`, `found`, `results`, `section`, `all-articles`, `topic`, `back`, `article-button`, those of `renderArticleCard`,
 * `article-question`, `article-resolved`, `article-unresolved`, `thanks`, `state`, `skeleton`, `tasu`.
 */
export class TasukeAcademy extends TasukeElement {
  static override styles = [
    theme,
    markdownStyles,
    articleStyles,
    css`
      .view {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--_space-4);
        padding: var(--_space-4);
      }
      .head {
        display: grid;
        gap: var(--_space-1);
      }
      .head h2 {
        font-size: 1.25rem;
        overflow-wrap: anywhere;
      }
      /* Focus on a title says where the customer is: it is not something to press. The room above it keeps the way back in sight. */
      h2[tabindex='-1'] {
        scroll-margin-block-start: 6rem;
      }
      h2[tabindex='-1']:focus {
        outline: none;
      }
      .back {
        justify-self: start;
        margin-inline-start: calc(-1 * var(--_space-2));
        text-align: start;
      }
      .note,
      .found {
        color: var(--_muted);
        font-size: 0.8125rem;
      }
      /* Out of the way while it says nothing, never out of the page: assistive technology announces only a change in what is already there. */
      .found:empty {
        position: absolute;
      }
      .search {
        max-width: 32rem;
      }
      .search-box {
        position: relative;
      }
      .search-box svg {
        position: absolute;
        inset-block: 0;
        inset-inline-start: var(--_space-3);
        margin-block: auto;
        color: var(--_muted);
        pointer-events: none;
      }
      .search input {
        padding-inline-start: calc(var(--_space-3) + 1.25rem + var(--_space-2));
        font-size: 1rem;
      }
      /* As many columns as the page has room for, and one in a phone. */
      .cards {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr));
        align-items: start;
        gap: var(--_space-4);
      }
      .articles h3,
      .articles h4 {
        overflow-wrap: anywhere;
      }
      .articles h4 {
        margin: var(--_space-2) 0 0;
        padding-inline: var(--_space-2);
        color: var(--_muted);
        font-family: var(--_font-heading);
        font-size: 0.8125rem;
        font-weight: 700;
        line-height: 1.25;
      }
      .articles .quiet {
        justify-self: start;
      }
      .card.untitled {
        padding-top: var(--_space-2);
      }
      /* What is read, and what a search finds, keeps the measure of the article (its 70ch) however wide the page is. */
      .view.article-view {
        max-width: calc(70ch + 4 * var(--_space-4));
      }
      .results {
        max-width: calc(70ch + 2 * var(--_space-4));
      }
      .question .secondary[aria-pressed='true'] {
        border-color: var(--_accent);
      }
      .question .secondary svg {
        flex: none;
        color: var(--_accent);
      }
    `,
  ];

  static override properties = {
    articleId: { attribute: 'article-id', reflect: true },
    home: { state: true },
    section: { state: true },
    words: { state: true },
    results: { state: true },
  };

  /** The article open (attribute `article-id`), whoever opened it; none is the list the customer came from. */
  declare articleId: string | undefined;
  declare private home: Read<Academy>;
  declare private section: OpenSection | undefined;
  /** What the search field says. */
  declare private words: string;
  /** What the words found; none while there are too few of them to search for. */
  declare private results: Read<readonly OfferedArticle[]> | undefined;

  private readonly reader = new ArticleReader(this, 'ACADEMY');
  /** The article last pressed: it opens under its title before it is read. */
  private pressed: OfferedArticle | undefined;
  /** The words last searched for: the same ones are not searched for twice in a row. */
  private searched = '';
  /** Counts the searches: only the answer to the last one lands. */
  private searches = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The article the page was last told of. */
  private announced: string | undefined;
  /** Where the customer was at the last update. */
  private place: Place | undefined;
  /** What had the focus before this update, if it was inside the element. */
  private active: Element | null = null;
  /** The customer pressed what moves them: the focus says it only in part, since Safari gives none to a button that is clicked. */
  private moved = false;
  /** What opened the section and the article: leaving one gives it the focus back. */
  private readonly origins = new Map<Place['kind'], Element | null>();

  constructor() {
    super();
    this.home = LOADING;
    this.words = '';
  }

  override t(key: Key, params?: Readonly<Record<string, string>>): string {
    return translateAcademy(this.language, key, params);
  }

  override connectedCallback(): void {
    if (!this.hasUpdated && !this.articleId) this.articleId = new URLSearchParams(window.location.search).get(ARTICLE_PARAMETER)?.trim() || undefined;
    super.connectedCallback();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    clearTimeout(this.timer);
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    const last = this.api;
    super.willUpdate(changed);
    this.active = this.shadowRoot?.activeElement ?? null;
    if (this.api !== last) {
      // The article of another academy is not in this one, unless the page has just named it.
      if (last !== undefined && ACADEMY.some((name) => changed.has(name)) && !changed.has('articleId')) this.articleId = undefined;
      this.startOver();
    }
    this.followArticle();
  }

  protected override updated(changed: PropertyValues<this>): void {
    super.updated(changed);
    this.announceArticle();
    this.moveFocus();
  }

  private startOver(): void {
    this.forgetSearch();
    this.words = '';
    this.section = undefined;
    this.reader.close();
    if (this.api !== undefined) void this.loadHome(this.api);
  }

  /** What `article-id` says is what is open. */
  private followArticle(): void {
    const articleId = this.articleId?.trim() || undefined;
    if (this.api === undefined || articleId === this.reader.open?.id) return;
    if (articleId === undefined) this.reader.close();
    else this.reader.read(this.pressed?.id === articleId ? this.pressed : { id: articleId });
  }

  private announceArticle(): void {
    const [last, articleId] = [this.announced, this.reader.open?.id];
    if (articleId === last) return;
    this.announced = articleId;
    if (last !== undefined) this.emit<ArticleReadDetail>('tasuke:article-closed', { articleId: last });
    if (articleId !== undefined) this.emit<ArticleReadDetail>('tasuke:article-opened', { articleId });
  }

  /**
   * Focus follows the customer: to the title of what they open, and back to what they had pressed when they leave it. When it is the page that moves them, only a focus that
   * was inside the element, and so would be lost, is moved.
   */
  private moveFocus(): void {
    const [from, to, active, moved] = [this.place, this.whereabouts, this.active, this.moved];
    this.place = to;
    this.moved = false;
    if (from === undefined || (from.kind === to.kind && from.id === to.id)) return;
    const back = DEPTH[to.kind] < DEPTH[from.kind];
    if (!moved && !back && from.kind !== to.kind) this.origins.set(to.kind, active);
    if (!moved && active === null) return;
    const origin = back ? this.origins.get(from.kind) : undefined;
    const target = origin?.isConnected === true ? origin : (this.renderRoot.querySelector('h2') ?? this.renderRoot.querySelector('[part~="back"]'));
    (target as HTMLElement | null)?.focus();
  }

  private get whereabouts(): Place {
    if (this.reader.open !== undefined) return { kind: 'article', id: this.reader.open.id };
    return this.section === undefined ? { kind: 'home', id: '' } : { kind: 'section', id: this.section.id };
  }

  private async loadHome(api: WidgetApi): Promise<void> {
    this.home = LOADING;
    const home = await settled(readAcademy(api));
    if (api === this.api) this.home = home;
  }

  private openSection(section: AcademySectionSummary, origin: Element): void {
    this.origins.set('section', origin);
    this.moved = true;
    void this.loadSection(section);
  }

  private async loadSection({ id, label }: Pick<AcademySection, 'id' | 'label'>): Promise<void> {
    const api = this.api;
    if (api === undefined) return;
    const opened: OpenSection = { id, label, content: LOADING };
    this.section = opened;
    const content = await settled(readSection(api, id));
    if (this.section === opened) this.section = { ...opened, content };
  }

  private closeSection(): void {
    this.section = undefined;
    this.moved = true;
  }

  private openArticle(article: OfferedArticle, origin: Element): void {
    this.origins.set('article', origin);
    this.moved = true;
    this.pressed = article;
    this.articleId = article.id;
  }

  private closeArticle(): void {
    this.articleId = undefined;
    this.moved = true;
  }

  private write(words: string): void {
    this.words = words;
    clearTimeout(this.timer);
    const wanted = words.trim();
    if (wanted.length < MIN_WORDS) this.forgetSearch();
    else if (wanted !== this.searched) this.timer = setTimeout(() => void this.search(), PAUSE_MS);
  }

  private forgetSearch(): void {
    clearTimeout(this.timer);
    this.searches += 1; // an answer on its way is for words no longer there
    this.searched = '';
    this.results = undefined;
  }

  private async search(): Promise<void> {
    clearTimeout(this.timer);
    const [api, words] = [this.api, this.words.trim()];
    if (api === undefined || words.length < MIN_WORDS) return;
    this.searched = words;
    const search = (this.searches += 1);
    if (this.results?.kind !== 'ready') this.results = LOADING; // what was found stays until the next answer
    const results = await settled(searchArticles(api, words, this.language));
    if (search === this.searches) this.results = results;
  }

  private submit(event: Event): void {
    event.preventDefault();
    if (this.words.trim() !== this.searched || this.results?.kind === 'error') void this.search();
  }

  override render(): TemplateResult {
    return html`${cache(this.renderView())}`;
  }

  private renderView(): TemplateResult {
    if (this.api === undefined) return renderState<Key>(this, { kind: 'error', textKey: this.configError });
    if (this.reader.open !== undefined) return this.renderArticle(this.reader.open);
    if (this.section !== undefined) return this.renderSection(this.section);
    return this.renderHome(this.home);
  }

  private renderHome(home: Read<Academy>): TemplateResult {
    if (home.kind === 'loading') return renderState<Key>(this, { kind: 'loading', shape: 'list' });
    if (home.kind === 'error') return renderState<Key>(this, { kind: 'error', textKey: home.reason, retry: () => (this.api === undefined ? undefined : void this.loadHome(this.api)) });
    const { name, sections } = home.value;
    const title = name ?? this.t('academy.title');
    if (sections.length === 0) {
      return html`<div class="view">
        <h2 tabindex="-1">${title}</h2>
        ${renderState<Key>(this, { kind: 'empty', titleKey: 'academy.emptyTitle', textKey: 'academy.emptyText' })}
      </div>`;
    }
    return html`<div class="view">
      ${this.renderHead(title)}
      <form class="search field" part="search" role="search" @submit=${(event: Event) => this.submit(event)}>
        <label for="search">${this.t('academy.search')}</label>
        <div class="search-box">
          ${magnifier('')}
          <input
            id="search"
            part="search-field"
            type="search"
            autocomplete="off"
            maxlength=${MAX_WORDS}
            .value=${live(this.words)}
            @input=${(event: Event) => this.write((event.target as HTMLInputElement).value)}
          />
        </div>
      </form>
      ${this.renderFound()} ${this.renderResults() ?? html`<div class="cards">${sections.map((section) => this.renderSummary(section))}</div>`}
    </div>`;
  }

  private renderHead(title: string): TemplateResult {
    return html`<header class="head" part="header">
      <h2 tabindex="-1">${title}</h2>
      ${this.renderNote()}
    </header>`;
  }

  /** ADR-0170 §10: over the lists and over each article, since a link opens one before any list is seen. */
  private renderNote(): TemplateResult {
    return html`<p class="note" part="note">${this.t('academy.note')}</p>`;
  }

  /** What the search is doing, or how much it found. When it found nothing the view says so by itself, so here it is only said to assistive technology. */
  private renderFound(): TemplateResult {
    const { results } = this;
    const none = results?.kind === 'ready' && results.value.length === 0;
    return html`<p id="found" class=${none ? 'visually-hidden' : 'found'} part="found" role="status">${this.foundText(results)}</p>`;
  }

  private foundText(results: Read<readonly OfferedArticle[]> | undefined): string | typeof nothing {
    if (results === undefined || results.kind === 'error') return nothing;
    if (results.kind === 'loading') return this.t('academy.searching');
    const count = results.value.length;
    if (count === 0) return this.t('academy.noneTitle');
    return count === 1 ? this.t('academy.foundOne') : this.t('academy.foundMany', { count: String(count) });
  }

  /** What was found, in place of the sections; nothing while there is nothing to show yet. */
  private renderResults(): TemplateResult | undefined {
    const { results } = this;
    if (results === undefined || results.kind === 'loading') return undefined;
    if (results.kind === 'error') return renderState<Key>(this, { kind: 'error', textKey: results.reason, retry: () => void this.search() });
    if (results.value.length === 0) return renderState<Key>(this, { kind: 'empty', titleKey: 'academy.noneTitle', textKey: 'academy.noneText', pose: 'searching' });
    return html`<section class="card articles untitled results" part="results" aria-labelledby="found">${this.renderRows(results.value)}</section>`;
  }

  private renderRows(articles: readonly OfferedArticle[]): TemplateResult | typeof nothing {
    return articles.length === 0 ? nothing : renderArticleList(articles, { open: (article, row) => this.openArticle(article, row) });
  }

  private labelOf({ label }: Pick<AcademySection, 'label'>): string {
    return label ?? this.t('academy.other');
  }

  private renderSummary(section: AcademySectionSummary): TemplateResult {
    const titleId = `section-${section.id}`;
    return html`<section class="card articles" part="section" aria-labelledby=${titleId}>
      <h3 id=${titleId}>${this.labelOf(section)}</h3>
      ${this.renderRows(section.articles)}
      ${section.articleCount > section.articles.length
        ? html`<button type="button" class="quiet" part="all-articles" aria-describedby=${titleId} @click=${(event: Event) => this.openSection(section, event.currentTarget as Element)}>
            ${this.t('academy.all', { count: String(section.articleCount) })}
          </button>`
        : nothing}
    </section>`;
  }

  private renderSection(section: OpenSection): TemplateResult {
    return html`<div class="view">
      <button type="button" class="quiet back" part="back" @click=${() => this.closeSection()}>${this.t('academy.back')}</button>
      ${this.renderHead(this.labelOf(section))} ${this.renderSectionContent(section)}
    </div>`;
  }

  private renderSectionContent(section: OpenSection): TemplateResult {
    const { content } = section;
    if (content.kind === 'loading') return renderState<Key>(this, { kind: 'loading', shape: 'list' });
    if (content.kind === 'error') {
      const gone = content.reason === 'academy.sectionGone';
      return renderState<Key>(this, { kind: 'error', textKey: content.reason, ...(gone ? { pose: 'searching' } : { retry: () => void this.loadSection(section) }) });
    }
    const { articles, topics } = content.value;
    return html`<div class="cards">
      ${articles.length === 0 ? nothing : html`<section class="card articles untitled" part="topic" aria-label=${this.labelOf(section)}>${this.renderRows(articles)}</section>`}
      ${branchesOf(topics).map((branch) => this.renderBranch(branch))}
    </div>`;
  }

  private renderBranch(branch: readonly AcademyTopic[]): TemplateResult {
    return html`<section class="card articles" part="topic" aria-labelledby=${`topic-${branch[0]?.id}`}>
      ${branch.map(({ id, name, depth, articles }) => html`${depth === 1 ? html`<h3 id=${`topic-${id}`}>${name}</h3>` : html`<h4 id=${`topic-${id}`}>${name}</h4>`} ${this.renderRows(articles)}`)}
    </section>`;
  }

  private renderArticle(article: OpenArticle): TemplateResult {
    return html`<div class="view article-view">
      <button type="button" class="quiet back" part="back" @click=${() => this.closeArticle()}>${this.backText}</button>
      ${this.renderNote()} ${renderArticleCard(this, this.reader, article)} ${article.body.kind === 'ready' ? this.renderQuestion() : nothing}
    </div>`;
  }

  private get backText(): string {
    if (this.section !== undefined) return this.t('academy.backToSection', { section: this.labelOf(this.section) });
    return this.results === undefined ? this.t('academy.back') : this.t('academy.backToResults');
  }

  /** Neither answer weighs more than the other; the one given carries a mark and can be changed. */
  private renderQuestion(): TemplateResult {
    const { answered } = this.reader;
    const answer = (resolved: boolean, part: string, key: Key): TemplateResult =>
      html`<button type="button" class="secondary" part=${part} aria-pressed=${answered === resolved ? 'true' : 'false'} @click=${() => this.reader.answer(resolved)}>
        ${answered === resolved ? check('') : nothing}${this.t(key)}
      </button>`;
    return html`<section class="card question" part="article-question" aria-labelledby="question-title">
      <h3 id="question-title">${this.t('academy.question')}</h3>
      <div class="question-actions">${answer(true, 'article-resolved', 'academy.yes')} ${answer(false, 'article-unresolved', 'academy.no')}</div>
      <p class="found" part="thanks" role="status">${answered === undefined ? nothing : this.t('academy.thanks')}</p>
    </section>`;
  }
}

if (!customElements.get('tasuke-academy')) customElements.define('tasuke-academy', TasukeAcademy);

declare global {
  interface HTMLElementTagNameMap {
    'tasuke-academy': TasukeAcademy;
  }
}
