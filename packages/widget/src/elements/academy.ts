import type {
  Academy,
  AcademyArticle,
  AcademyPath,
  AcademyPathSummary,
  AcademySection,
  AcademySectionSummary,
  AcademyTopic,
  CompanyPersonList,
  CompanySubjectList,
  CustomerExam,
  OfferedCertificateList,
  OfferedExam,
} from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { PropertyValues, TemplateResult } from 'lit';
import { cache } from 'lit/directives/cache.js';
import { live } from 'lit/directives/live.js';
import { completeArticle, readAcademy, readCertificates, readCompanyPeople, readCompanySubjects, readPath, readSection, searchArticles } from '../api/academy-api.js';
import type { WidgetApi } from '../api/widget-api.js';
import { formatDay } from '../format/dates.js';
import { translateAcademy } from '../i18n/academy-messages.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { theme } from '../theme/theme.js';
import { certificateStyles, CertificateViewer, renderCertificate, renderCertificateList, renderSeeCertificate } from './academy-certificates.js';
import type { OpenCertificate } from './academy-certificates.js';
import { companyStyles, PersonViewer, renderCompanyPeople, renderCompanySubjects, renderPerson, renderSubject, renderWays, seeMore, startOf, SubjectViewer } from './academy-company.js';
import type { CompanyWay, Paged } from './academy-company.js';
import { examStyles, ExamTaker, renderExam, renderExamOffer, renderExamStep } from './academy-exam.js';
import type { OpenExam } from './academy-exam.js';
import { countOf, inPlace, isDue, isStarted, nextOf, pathStyles, renderMark, renderProgress, renderStep } from './academy-paths.js';
import { isGone, LatestRead, LOADING, renderUnread, settled } from './academy-read.js';
import type { Read } from './academy-read.js';
import { ArticleReader } from './article-reader.js';
import type { ArticleReadDetail, ArticleToRead, OpenArticle } from './article-reader.js';
import { articleStyles, renderArticleCard, renderArticleList } from './article-view.js';
import { check, chevron, info, magnifier } from './icons.js';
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

/** How many paths the home shows until it is asked for all of them. */
const PATHS_SHOWN = 5;

/** What is open in place of the home, a section, a path, «Mis certificados» or «Avance de tu empresa», in one of its two ways: its name is known from there. */
interface OpenList<K extends 'section' | 'path' | 'certificates' | CompanyWay, T> {
  readonly kind: K;
  readonly id: string;
  readonly label: string | null;
  readonly content: Read<T>;
}
type OpenSection = OpenList<'section', AcademySection>;
type OpenPath = OpenList<'path', AcademyPath>;
type OpenCertificates = OpenList<'certificates', OfferedCertificateList>;
type OpenPeople = OpenList<'people', Paged<CompanyPersonList>>;
type OpenSubjects = OpenList<'subjects', CompanySubjectList>;
type OpenListed = OpenSection | OpenPath | OpenCertificates | OpenPeople | OpenSubjects;

/** «Avance de tu empresa», seen one way or the other: it is the same place, so going from one to the other leaves the focus on what was pressed. */
const companyBy = (kind: CompanyWay): OpenListed => ({ kind, id: 'company', label: null, content: LOADING });
const isOfCompany = (list: OpenListed): list is OpenPeople | OpenSubjects => list.kind === 'people' || list.kind === 'subjects';

/**
 * Where the customer is. A list lies over the home, an article over either, a row of «Avance de tu empresa» over it, an exam over its article or its path, and a certificate over whichever it was
 * opened from.
 */
interface Place {
  readonly kind: 'home' | 'list' | 'row' | 'article' | 'exam' | 'certificate';
  readonly id: string;
}

const DEPTH: Readonly<Record<Place['kind'], number>> = { home: 0, list: 1, row: 2, article: 2, exam: 3, certificate: 4 };

/** The topics of a section, which the API lists each before those inside it, by branch. */
const branchesOf = (topics: readonly AcademyTopic[]): AcademyTopic[][] =>
  topics.reduce<AcademyTopic[][]>((branches, topic) => {
    const branch = branches.at(-1);
    if (topic.depth === 1 || branch === undefined) branches.push([topic]);
    else branch.push(topic);
    return branches;
  }, []);

const isSame = (a: Place, b: Place | undefined): boolean => a.kind === b?.kind && a.id === b.id;

/** `list` with what was read of it; nothing when the answer is no longer for it. */
const withContent = <K extends OpenListed['kind'], T>(list: OpenList<K, T>, content: Read<T> | undefined): OpenList<K, T> | undefined => (content === undefined ? undefined : { ...list, content });

/**
 * The academy of a product, or of a group of them (ADR-0170 §8), in a page of the product: its paths with how far the customer is in each (§5), its published articles by section
 * (a first-level topic, or an alias of the group), a search, each article with «¿Te sirvió?» and «Marcar como leído», or its exam (§6), and «Mis certificados» (§7). Whoever follows the training
 * of their company also sees what its people completed or passed, by person and by path and article (§10).
 *
 * `article-id` is the article open, whoever opened it: the customer (it is reflected), the page, or `?tasuke-article=<id>` in the page's address, read once. The page takes it
 * off to go back. The element never writes the page's address: a page with a router does, from `tasuke:article-opened` and `tasuke:article-closed` ({ articleId }), which
 * say every change. The words the customer searches for go to the search alone, and what they answer in an exam to its correction: never into an address, an attribute or an event. Nor does
 * their name, which their certificates carry, or that of anybody of their company.
 *
 * Parts: `header`, `note`, `my-certificates`, `company-progress`, `search`, `search-field`, `found`, `results`, `paths`, `path-button`, `progress`, `all-paths`, `section`, `all-articles`, `topic`, `back`,
 * `path-description`, `path-progress`, `path-continue`, `path-articles`, `article-button`, `updated`, those of `renderArticleCard`, `article-question`, `article-resolved`,
 * `article-unresolved`, `thanks`, `completion`, `completed`, `complete`, `complete-note`, `complete-error`, `see-certificate`, `next`, `path-done`, `to-path`, `certificates`,
 * `certificate-button`, those of an exam (`academy-exam.ts`), of a certificate (`academy-certificates.ts`) and of the progress of the company (`academy-company.ts`), `state`, `skeleton`, `tasu`.
 */
export class TasukeAcademy extends TasukeElement {
  static override styles = [
    theme,
    markdownStyles,
    articleStyles,
    pathStyles,
    examStyles,
    certificateStyles,
    companyStyles,
    css`
      .view {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--_space-4);
        padding: var(--_space-4);
      }
      .top {
        display: flex;
        flex-wrap: wrap;
        align-items: start;
        gap: var(--_space-3) var(--_space-4);
      }
      .top > .head {
        flex: 1 1 16rem;
      }
      .head {
        display: grid;
        gap: var(--_space-1);
        min-width: 0;
      }
      .head h2 {
        font-size: 1.25rem;
        overflow-wrap: anywhere;
      }
      /* Focus on a title says where the customer is: it is not something to press. The room above it keeps the way back in sight. */
      h2[tabindex='-1'] {
        scroll-margin-block-start: 6rem;
      }
      [tabindex='-1']:focus {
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
      /* Out of the way while they say nothing, never out of the page: assistive technology announces only a change in what is already there. */
      [role='status']:empty {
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
      .articles .quiet,
      .view > .action,
      .completion .action,
      .completion .secondary {
        justify-self: start;
      }
      /* What guides through the rest goes over it, as wide as all of it. */
      .paths {
        grid-column: 1 / -1;
      }
      .paths ul {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(20rem, 100%), 1fr));
        gap: var(--_space-1);
      }
      .articles.paths li + li {
        border-top: 0;
      }
      .card.untitled {
        padding-top: var(--_space-2);
      }
      .path-about {
        max-width: 70ch;
        overflow-wrap: anywhere;
      }
      .completion .action,
      .completion .secondary {
        text-align: start;
        overflow-wrap: anywhere;
      }
      .due {
        display: grid;
        gap: var(--_space-2);
      }
      /* What is read, a path, and what a search finds, keep the measure of the article (its 70ch) however wide the page is. */
      .view.article-view {
        max-width: calc(70ch + 4 * var(--_space-4));
      }
      .results {
        max-width: calc(70ch + 2 * var(--_space-4));
      }
      /* The one of several that is chosen, which also carries a check. */
      .secondary[aria-pressed='true'] {
        border-color: var(--_accent);
      }
      .secondary[aria-pressed] svg {
        flex: none;
        color: var(--_accent);
      }
    `,
  ];

  static override properties = {
    articleId: { attribute: 'article-id', reflect: true },
    home: { state: true },
    allPaths: { state: true },
    list: { state: true },
    words: { state: true },
    results: { state: true },
    completing: { state: true },
  };

  /** The article open (attribute `article-id`), whoever opened it; none is the list the customer came from. */
  declare articleId: string | undefined;
  declare private home: Read<Academy>;
  /** The home shows every path, not the first ones alone. */
  declare private allPaths: boolean;
  declare private list: OpenListed | undefined;
  /** What the search field says. */
  declare private words: string;
  /** What the words found; none while there are too few of them to search for. */
  declare private results: Read<readonly AcademyArticle[]> | undefined;
  /** The article the customer said they completed, while the API is told of it, and why it could not be. */
  declare private completing: { readonly articleId: string; readonly reason?: AcademyKey } | undefined;

  private readonly reader = new ArticleReader(this, 'ACADEMY');
  private readonly exams = new ExamTaker(this, (exam) => this.examPassed(exam));
  private readonly certificates = new CertificateViewer(this);
  private readonly person = new PersonViewer(this);
  private readonly subject = new SubjectViewer(this);
  /** What the open certificate was opened from. */
  private under: Place | undefined;
  /** The article last pressed: it opens under its title before it is read. */
  private pressed: ArticleToRead | undefined;
  private readonly homeRead = new LatestRead();
  private readonly listRead = new LatestRead();
  /** The next page of the people of the company, apart from the list, which may be read again meanwhile. */
  private readonly peopleRead = new LatestRead();
  private readonly searchRead = new LatestRead();
  /** The words last searched for: the same ones are not searched for twice in a row. */
  private searched = '';
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The article the page was last told of. */
  private announced: string | undefined;
  /** Where the customer was at the last update. */
  private place: Place | undefined;
  /** What had the focus before this update, if it was inside the element. */
  private active: Element | null = null;
  /** The customer pressed what moves them: the focus says it only in part, since Safari gives none to a button that is clicked. */
  private moved = false;
  /** What opened each place but the home: leaving it gives it the focus back. */
  private readonly origins = new Map<Place['kind'], Element | null>();

  constructor() {
    super();
    this.home = LOADING;
    this.allPaths = false;
    this.words = '';
  }

  override t(key: AcademyKey, params?: Readonly<Record<string, string>>): string {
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
    // An exam is open over its article or its path: without it under, it is not.
    if (this.exams.open !== undefined && this.exams.open.id !== (this.reader.open ?? this.list)?.id) this.exams.close();
    // A row of «Avance de tu empresa» is open over its list, unless the page opened an article.
    if (this.person.open !== undefined && (this.list?.kind !== 'people' || this.reader.open !== undefined)) this.person.close();
    if (this.subject.open !== undefined && (this.list?.kind !== 'subjects' || this.reader.open !== undefined)) this.subject.close();
    // So is a certificate over what it was opened from.
    if (this.certificates.open !== undefined && !isSame(this.below, this.under)) this.certificates.close();
  }

  protected override updated(changed: PropertyValues<this>): void {
    super.updated(changed);
    this.announceArticle();
    this.moveFocus();
  }

  private startOver(): void {
    this.forgetSearch();
    this.words = '';
    this.allPaths = false;
    this.completing = undefined;
    this.closeList();
    this.reader.close();
    this.exams.forget();
    this.certificates.close();
    this.loadHome();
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
    if (from === undefined || isSame(from, to)) return;
    const back = DEPTH[to.kind] < DEPTH[from.kind];
    if (!moved && !back && from.kind !== to.kind) this.origins.set(to.kind, active);
    if (!moved && active === null) return;
    const origin = back ? this.originOf(from) : undefined;
    const target = origin?.isConnected === true ? origin : (this.renderRoot.querySelector('h2') ?? this.renderRoot.querySelector('[part~="back"]'));
    (target as HTMLElement | null)?.focus();
  }

  /** What the customer had pressed to be there. In a path they go on from one article to the next, so it is the row of the one they leave. */
  private originOf({ kind, id }: Place): Element | null | undefined {
    if (kind === 'article' && this.list?.kind === 'path') return [...this.renderRoot.querySelectorAll<HTMLElement>('[data-article]')].find((row) => row.dataset['article'] === id);
    return this.origins.get(kind);
  }

  private get whereabouts(): Place {
    const { open } = this.certificates;
    return open === undefined ? this.below : { kind: 'certificate', id: open.id };
  }

  /** The same, whatever certificate is open. */
  private get below(): Place {
    if (this.exams.open !== undefined) return { kind: 'exam', id: this.exams.open.id };
    if (this.reader.open !== undefined) return { kind: 'article', id: this.reader.open.id };
    if (this.row !== undefined) return { kind: 'row', id: this.row.row.id };
    return this.list === undefined ? { kind: 'home', id: '' } : { kind: 'list', id: this.list.id };
  }

  private loadHome(): void {
    this.home = LOADING;
    void this.readHome();
  }

  /** Reads the home. One that was read already stays as it is until the answer comes, and when none does. */
  private async readHome(): Promise<void> {
    if (this.api === undefined) return;
    const home = await this.homeRead.of(readAcademy(this.api));
    if (home === undefined) return;
    if (this.home.kind !== 'ready') this.home = home;
    else if (home.kind === 'ready') this.home = { ...home, value: { ...home.value, paths: inPlace(home.value.paths, this.home.value.paths) } };
  }

  private async showAllPaths(): Promise<void> {
    this.allPaths = true;
    await this.updateComplete;
    this.renderRoot.querySelectorAll<HTMLElement>('[part~="path-button"]')[PATHS_SHOWN]?.focus();
  }

  private openList(list: OpenListed, origin: Element): void {
    this.origins.set('list', origin);
    this.moved = true;
    this.loadList(list);
  }

  private loadList(list: OpenListed): void {
    this.peopleRead.drop();
    this.list = { ...list, content: LOADING };
    void this.readList();
  }

  /** Reads what is open in place of the home, as `readHome` does. */
  private async readList(): Promise<void> {
    const { api, list } = this;
    if (api === undefined || list === undefined) return;
    const next = await this.readAgain(api, list);
    if (next === undefined || (next.content.kind !== 'ready' && this.list?.content.kind === 'ready')) return;
    this.peopleRead.drop(); // a page on its way goes under a list that is no longer there
    this.list = next;
  }

  private async readAgain(api: WidgetApi, list: OpenListed): Promise<OpenListed | undefined> {
    if (list.kind === 'section') return withContent(list, await this.listRead.of(readSection(api, list.id)));
    if (list.kind === 'path') return withContent(list, await this.listRead.of(readPath(api, list.id)));
    if (list.kind === 'people') return withContent(list, await this.listRead.of(readCompanyPeople(api).then(startOf)));
    if (list.kind === 'subjects') return withContent(list, await this.listRead.of(readCompanySubjects(api)));
    return withContent(list, await this.listRead.of(readCertificates(api)));
  }

  private morePeople(): void {
    const { api, list } = this;
    if (api === undefined || list?.kind !== 'people' || list.content.kind !== 'ready') return;
    void seeMore({ host: this, read: this.peopleRead, people: list.content.value, ask: (cursor) => readCompanyPeople(api, cursor), show: (content) => (this.list = { ...list, content }) });
  }

  private closeList(): void {
    this.listRead.drop();
    this.peopleRead.drop();
    this.list = undefined;
  }

  private leaveList(): void {
    this.closeList();
    this.moved = true;
  }

  /** The row of «Avance de tu empresa» that is open. */
  private get row(): (typeof this.person | typeof this.subject)['open'] {
    return this.person.open ?? this.subject.open;
  }

  private seeRow(origin: Element, see: () => void): void {
    this.origins.set('row', origin);
    this.moved = true;
    see();
  }

  private leaveRow(): void {
    const { row, list } = this;
    this.person.close();
    this.subject.close();
    this.moved = true;
    // The list still has what is no longer there.
    if (list !== undefined && row?.content.kind === 'error' && isGone(row.content.reason)) this.loadList(list);
  }

  private openArticle(article: ArticleToRead, origin?: Element): void {
    this.origins.set('article', origin ?? null);
    this.moved = true;
    this.pressed = article;
    this.articleId = article.id;
  }

  private closeArticle(): void {
    this.articleId = undefined;
    this.moved = true;
  }

  private openExam({ id, title, language }: ArticleToRead, origin: Element): void {
    this.origins.set('exam', origin);
    this.moved = true;
    this.exams.take({ id, title: title ?? '', language });
  }

  private closeExam(): void {
    this.exams.close();
    this.moved = true;
  }

  private seeCertificate(id: string, origin: Element): void {
    this.origins.set('certificate', origin);
    this.moved = true;
    this.under = this.below;
    this.certificates.see(id);
  }

  private closeCertificate(): void {
    const [{ open }, { list }] = [this.certificates, this];
    if (open?.content.kind === 'ready' && list?.kind === 'certificates' && list.content.kind === 'ready') {
      // It may have been annulled since the list was read.
      const { id, annulledAt } = open.content.value;
      const items = list.content.value.items.map((item) => (item.id === id ? { ...item, annulledAt } : item));
      this.list = { ...list, content: { kind: 'ready', value: { items } } };
    }
    this.certificates.close();
    this.moved = true;
  }

  /** The customer passed the exam of an article, which completes it, or that of a path. Unless what is open said so already, every list says it from its next read. */
  private examPassed({ id, passedAt }: CustomerExam): void {
    const exam = this.offered(id);
    if (passedAt === null || (exam !== null && exam.passedAt !== null)) return;
    if (this.reader.open?.id === id && exam !== null) {
      this.reader.exam = { ...exam, passedAt };
      this.reader.completion = { completedAt: passedAt, updated: false };
      this.requestUpdate();
    }
    this.readLists();
  }

  /** What the open article, or the open path, says of its exam. */
  private offered(id: string): OfferedExam | null {
    const { reader, list } = this;
    if (reader.open?.id === id) return reader.exam;
    return list?.kind === 'path' && list.id === id && list.content.kind === 'ready' ? list.content.value.exam : null;
  }

  private readLists(): void {
    void this.readHome();
    void this.readList();
    void this.searchAgain();
  }

  /** «Marcar como leído» (ADR-0170 §5): the customer completed the publication they read. Every list says it from its next read. */
  private async complete(articleId: string, number: number): Promise<void> {
    const { api } = this;
    if (api === undefined || (this.completing?.articleId === articleId && this.completing.reason === undefined)) return;
    this.completing = { articleId };
    const answer = await settled(completeArticle(api, articleId, number));
    if (api !== this.api) return;
    const waiting = this.completing?.articleId === articleId;
    if (answer.kind !== 'ready') {
      if (waiting && answer.kind === 'error') this.completing = { articleId, reason: answer.reason };
      return;
    }
    if (waiting) this.completing = undefined;
    this.readLists();
    if (this.reader.open?.id !== articleId) return; // the customer went on
    // The button goes: the focus it had, or would have (Safari gives none to a button that is clicked), stays with what says it is done, or goes to the title of what there is to read.
    const held = this.shadowRoot?.activeElement?.matches('[part~="complete"]') ?? document.activeElement === document.body;
    const { updated } = answer.value;
    if (updated) this.reader.retry(); // it was published again while it was open: what changed is not on screen
    else this.reader.completion = answer.value;
    this.requestUpdate();
    await this.updateComplete;
    if (held) this.renderRoot.querySelector<HTMLElement>(updated ? 'h2' : '[part~="completed"]')?.focus();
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
    this.searchRead.drop();
    this.searched = '';
    this.results = undefined;
  }

  private async search(): Promise<void> {
    clearTimeout(this.timer);
    const [api, words] = [this.api, this.words.trim()];
    if (api === undefined || words.length < MIN_WORDS) return;
    this.searched = words;
    if (this.results?.kind !== 'ready') this.results = LOADING; // what was found stays until the next answer
    this.results = (await this.searchRead.of(searchArticles(api, words, this.language))) ?? this.results;
  }

  /** What was found, as it is now; what is there stays when it cannot be read. */
  private async searchAgain(): Promise<void> {
    if (this.api === undefined || this.results?.kind !== 'ready') return;
    const results = await this.searchRead.of(searchArticles(this.api, this.searched, this.language));
    if (results?.kind === 'ready') this.results = results;
  }

  private submit(event: Event): void {
    event.preventDefault();
    if (this.words.trim() !== this.searched || this.results?.kind === 'error') void this.search();
  }

  override render(): TemplateResult {
    return html`${cache(this.renderView())}`;
  }

  private renderView(): TemplateResult {
    if (this.api === undefined) return renderState<AcademyKey>(this, { kind: 'error', textKey: this.configError });
    if (this.certificates.open !== undefined) return this.renderCertificate(this.certificates.open);
    if (this.exams.open !== undefined) return this.renderExam(this.exams.open);
    if (this.reader.open !== undefined) return this.renderArticle(this.reader.open);
    const back = { text: this.backText, leave: () => this.leaveRow() };
    if (this.person.open !== undefined) return renderPerson(this, this.person, this.person.open, back);
    if (this.subject.open !== undefined) return renderSubject(this, this.subject, this.subject.open, back);
    if (this.list !== undefined) return this.renderList(this.list);
    return this.renderHome(this.home);
  }

  private renderHome(home: Read<Academy>): TemplateResult {
    if (home.kind === 'loading') return renderState<AcademyKey>(this, { kind: 'loading', shape: 'list' });
    if (home.kind === 'error') return renderState<AcademyKey>(this, { kind: 'error', textKey: home.reason, retry: () => this.loadHome() });
    const { name, paths, sections, certificateCount, companyProgress } = home.value;
    const title = name ?? this.t('academy.title');
    const certificates = certificateCount > 0 ? this.renderMyCertificates() : nothing;
    if (paths.length + sections.length === 0) {
      return html`<div class="view">
        <div class="top"><header class="head"><h2 tabindex="-1">${title}</h2></header>${certificates}</div>
        ${renderState<AcademyKey>(this, { kind: 'empty', titleKey: 'academy.emptyTitle', textKey: 'academy.emptyText' })}
      </div>`;
    }
    return html`<div class="view">
      <div class="top">${this.renderHead(title)} ${certificates} ${companyProgress ? this.renderCompanyProgress() : nothing}</div>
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
      ${this.renderFound()} ${this.renderResults() ?? html`<div class="cards">${this.renderPaths(paths)} ${sections.map((section) => this.renderSummary(section))}</div>`}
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

  /** ADR-0170 §8: once there is one, whatever is published. */
  private renderMyCertificates(): TemplateResult {
    const open = (origin: Element): void => this.openList({ kind: 'certificates', id: 'certificates', label: null, content: LOADING }, origin);
    return html`<button type="button" class="secondary" part="my-certificates" @click=${(event: Event) => open(event.currentTarget as Element)}>${this.t('academy.myCertificates')}</button>`;
  }

  /** ADR-0170 §10: for whoever follows the training of their company, where their product shows it. */
  private renderCompanyProgress(): TemplateResult {
    return html`<button type="button" class="secondary" part="company-progress" @click=${(event: Event) => this.openList(companyBy('people'), event.currentTarget as Element)}>${this.t('academy.companyProgress')}</button>`;
  }

  /** What the search is doing, or how much it found. When it found nothing the view says so by itself, so here it is only said to assistive technology. */
  private renderFound(): TemplateResult {
    const { results } = this;
    const none = results?.kind === 'ready' && results.value.length === 0;
    return html`<p id="found" class=${none ? 'visually-hidden' : 'found'} part="found" role="status">${this.foundText(results)}</p>`;
  }

  private foundText(results: Read<readonly AcademyArticle[]> | undefined): string | typeof nothing {
    if (results === undefined || results.kind === 'error') return nothing;
    if (results.kind === 'loading') return this.t('academy.searching');
    const count = results.value.length;
    if (count === 0) return this.t('academy.noneTitle');
    return countOf(this, count);
  }

  /** What was found, in place of the sections; nothing while there is nothing to show yet. */
  private renderResults(): TemplateResult | undefined {
    const { results } = this;
    if (results === undefined || results.kind === 'loading') return undefined;
    if (results.kind === 'error') return renderState<AcademyKey>(this, { kind: 'error', textKey: results.reason, retry: () => void this.search() });
    if (results.value.length === 0) return renderState<AcademyKey>(this, { kind: 'empty', titleKey: 'academy.noneTitle', textKey: 'academy.noneText', pose: 'searching' });
    return html`<section class="card articles untitled results" part="results" aria-labelledby="found">${this.renderRows(results.value)}</section>`;
  }

  private renderRows(articles: readonly AcademyArticle[]): TemplateResult | typeof nothing {
    return articles.length === 0 ? nothing : renderArticleList(articles, { open: (article, row) => this.openArticle(article, row), mark: (article) => renderMark(this, article) });
  }

  private labelOf({ label }: Pick<AcademySection, 'label'>): string {
    return label ?? this.t('academy.other');
  }

  /** ADR-0170 §5: what guides through several articles. The API says first the ones the customer is in the middle of. */
  private renderPaths(paths: readonly AcademyPathSummary[]): TemplateResult | typeof nothing {
    if (paths.length === 0) return nothing;
    const shown = this.allPaths ? paths : paths.slice(0, PATHS_SHOWN);
    return html`<section class="card articles paths" part="paths" aria-labelledby="paths-title">
      <h3 id="paths-title">${this.t('academy.paths')}</h3>
      <ul>
        ${shown.map(
          (path) =>
            html`<li>
              <button type="button" class="article-button" part="path-button" data-path=${path.id} @click=${(event: Event) => this.openPath(path, event.currentTarget as Element)}>
                <span class="article-title">${path.title}</span> <span class="article-summary">${path.description}</span> <span class="progress">${renderProgress(this, path)}</span>${chevron('')}
              </button>
            </li>`,
        )}
      </ul>
      ${shown.length < paths.length
        ? html`<button type="button" class="quiet" part="all-paths" @click=${() => void this.showAllPaths()}>${this.t('academy.allPaths', { count: String(paths.length) })}</button>`
        : nothing}
    </section>`;
  }

  private openPath({ id, title }: AcademyPathSummary, origin: Element): void {
    this.openList({ kind: 'path', id, label: title, content: LOADING }, origin);
  }

  private renderSummary(section: AcademySectionSummary): TemplateResult {
    const titleId = `section-${section.id}`;
    return html`<section class="card articles" part="section" aria-labelledby=${titleId}>
      <h3 id=${titleId}>${this.labelOf(section)}</h3>
      ${this.renderRows(section.articles)}
      ${section.articleCount > section.articles.length
        ? html`<button type="button" class="quiet" part="all-articles" aria-describedby=${titleId} @click=${(event: Event) => this.openList({ kind: 'section', id: section.id, label: section.label, content: LOADING }, event.currentTarget as Element)}>
            ${this.t('academy.all', { count: String(section.articleCount) })}
          </button>`
        : nothing}
    </section>`;
  }

  private nameOf(list: OpenListed): string {
    if (isOfCompany(list)) return this.t('academy.companyProgress');
    return list.kind === 'certificates' ? this.t('academy.myCertificates') : this.labelOf(list);
  }

  private renderList(list: OpenListed): TemplateResult {
    const title = this.nameOf(list);
    return html`<div class="view">
      <button type="button" class="quiet back" part="back" @click=${() => this.leaveList()}>${this.t('academy.back')}</button>
      ${list.kind === 'certificates' || isOfCompany(list) ? html`<header class="head" part="header"><h2 tabindex="-1">${title}</h2></header>` : this.renderHead(title)}
      ${isOfCompany(list) ? renderWays(this, list.kind, (way) => this.loadList(companyBy(way))) : nothing} ${this.renderListContent(list)}
    </div>`;
  }

  private renderListContent(list: OpenListed): TemplateResult {
    if (list.content.kind !== 'ready') return renderUnread(this, list.content, () => this.loadList(list));
    switch (list.kind) {
      case 'section':
        return this.renderSection(list.content.value);
      case 'path':
        return this.renderPath(list.content.value);
      case 'certificates':
        return renderCertificateList(this, list.content.value.items, (id, row) => this.seeCertificate(id, row));
      case 'people':
        return renderCompanyPeople(this, list.content.value, { see: (person, row) => this.seeRow(row, () => this.person.see(person)), more: () => this.morePeople() });
      case 'subjects':
        return renderCompanySubjects(this, list.content.value, (subject, row) => this.seeRow(row, () => this.subject.see(subject)));
    }
  }

  private renderPath(path: AcademyPath): TemplateResult {
    const { exam } = path;
    const next = path.finishedAt === null ? nextOf(path.articles, -1) : undefined;
    const last = path.finishedAt === null && next === undefined && isDue(exam);
    const take = (origin: Element): void => this.openExam(path, origin);
    return html`<p class="path-about" part="path-description">${path.description}</p>
      <p class="progress" part="path-progress">${renderProgress(this, { ...path, articleCount: path.articles.length })}</p>
      ${next === undefined && !last
        ? nothing
        : html`<button type="button" class="action" part="path-continue" @click=${({ currentTarget }: Event) => (next === undefined ? take(currentTarget as Element) : this.openArticle(next, currentTarget as Element))}>
            ${this.t(last ? 'academy.takeExam' : isStarted(path) ? 'academy.pathContinue' : 'academy.pathStart')}
          </button>`}
      ${path.finishedAt !== null && path.givesCertificate ? renderSeeCertificate(this, 'action', (origin) => this.seeCertificate(path.id, origin)) : nothing}
      <section class="card articles untitled results" part="path-articles" aria-label=${path.title}>
        ${renderArticleList(path.articles, {
          open: (article, row) => this.openArticle(article, row),
          mark: (article) => renderMark(this, article),
          step: renderStep,
          last: exam === null ? nothing : renderExamStep(this, exam, path.articles.length + 1, take),
        })}
      </section>`;
  }

  private renderSection(section: AcademySection): TemplateResult {
    const { articles, topics } = section;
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
      ${this.renderNote()} ${this.reader.completion?.updated === true ? html`<p class="updated" part="updated">${info('')}${this.t('academy.updated')}</p>` : nothing}
      ${renderArticleCard(this, this.reader, article)} ${article.body.kind === 'ready' ? html`${this.renderQuestion()} ${this.renderCompletion(article, article.body.number)}` : nothing}
    </div>`;
  }

  private renderExam(exam: OpenExam): TemplateResult {
    return renderExam(this, this.exams, exam, {
      back: () => this.closeExam(),
      review: (article) => this.openArticle(article),
      certificate: (origin) => this.seeCertificate(exam.id, origin),
      onwards: (second) => this.renderNext(exam.id, second),
    });
  }

  private renderCertificate(certificate: OpenCertificate): TemplateResult {
    const { reader, exams } = this;
    const text = exams.open !== undefined ? this.t('academy.backToExam') : reader.open !== undefined ? this.t('academy.backTo', { place: reader.open.title ?? '' }) : this.backText;
    return renderCertificate(this, this.certificates, certificate, { text, leave: () => this.closeCertificate() });
  }

  private get backText(): string {
    if (this.list !== undefined) return this.t('academy.backTo', { place: this.nameOf(this.list) });
    return this.results === undefined ? this.t('academy.back') : this.t('academy.backToResults');
  }

  /** Neither answer weighs more than the other; the one given carries a mark and can be changed. */
  private renderQuestion(): TemplateResult {
    const { answered } = this.reader;
    const answer = (resolved: boolean, part: string, key: AcademyKey): TemplateResult =>
      html`<button type="button" class="secondary" part=${part} aria-pressed=${answered === resolved ? 'true' : 'false'} @click=${() => this.reader.answer(resolved)}>
        ${answered === resolved ? check('') : nothing}${this.t(key)}
      </button>`;
    return html`<section class="card question" part="article-question" aria-labelledby="question-title">
      <h3 id="question-title">${this.t('academy.question')}</h3>
      <div class="question-actions">${answer(true, 'article-resolved', 'academy.yes')} ${answer(false, 'article-unresolved', 'academy.no')}</div>
      <p class="found" part="thanks" role="status">${answered === undefined ? nothing : this.t('academy.thanks')}</p>
    </section>`;
  }

  /**
   * The last card, where the customer goes on from (ADR-0170 §5): «Marcar como leído», with who sees it said beside it before anything is kept (§10), or the exam that completes the article (§6),
   * its certificate (§7), and the rest of the path. Whoever had completed it before it had an exam may take it.
   */
  private renderCompletion(article: OpenArticle, number: number): TemplateResult {
    const { completion, exam, givesCertificate } = this.reader;
    const examIsDue = isDue(exam);
    const examFirst = examIsDue && completion === null;
    const due = !examFirst && (completion === null || completion.updated);
    return html`<div class="card completion" part="completion">
      <p class="completed" part="completed" role="status" tabindex="-1">${this.completedText === undefined ? nothing : html`${check('')}${this.completedText}`}</p>
      ${due ? this.renderDue(article.id, number) : nothing}
      ${examIsDue ? renderExamOffer(this, exam, givesCertificate, examFirst ? 'action' : 'secondary', (origin) => this.openExam(article, origin)) : nothing}
      ${givesCertificate && exam !== null && !examIsDue ? renderSeeCertificate(this, 'secondary', (origin) => this.seeCertificate(article.id, origin)) : nothing}
      ${this.renderNext(article.id, due || examFirst)}
    </div>`;
  }

  private get completedText(): string | undefined {
    const { completion, exam } = this.reader;
    if (exam !== null && exam.passedAt !== null) return this.t('academy.passedOn', { date: formatDay(exam.passedAt, this.language) });
    return completion === null ? undefined : this.t('academy.completedOn', { date: formatDay(completion.completedAt, this.language) });
  }

  private renderDue(articleId: string, number: number): TemplateResult {
    const sent = this.completing?.articleId === articleId ? this.completing : undefined;
    return html`<div class="due">
      <button
        type="button"
        class="action"
        part="complete"
        aria-describedby="complete-note"
        aria-disabled=${sent !== undefined && sent.reason === undefined ? 'true' : 'false'}
        @click=${() => void this.complete(articleId, number)}
      >
        ${this.t('academy.complete')}
      </button>
      <p id="complete-note" class="note" part="complete-note">${this.t('academy.completeNote')}</p>
      ${sent?.reason === undefined ? nothing : html`<p class="field-error" part="complete-error" role="alert">${this.t(sent.reason)}</p>`}
    </div>`;
  }

  /**
   * Where the path goes from this article, or from its exam. Completing the article comes first and does not block: until then what follows is the `second` action. A finished path leads to
   * its certificate, which its exam offers by itself.
   */
  private renderNext(id: string, second: boolean): TemplateResult | typeof nothing {
    const path = this.list?.kind === 'path' && this.list.content.kind === 'ready' ? this.list.content.value : undefined;
    const at = path?.articles.findIndex((article) => article.id === id) ?? -1;
    if (path === undefined || (at === -1 && path.id !== id)) return nothing;
    const finished = path.finishedAt !== null;
    const next = finished ? undefined : nextOf(path.articles, at);
    const weight = second ? 'secondary' : 'action';
    const certified = finished && at !== -1 && path.givesCertificate;
    const onwards = (name: TemplateResult, open: (origin: Element) => void): TemplateResult =>
      html`<button type="button" class=${weight} part="next" @click=${(event: Event) => open(event.currentTarget as Element)}><span>${this.t('academy.next')} ${name}</span></button>`;
    return html`<p class="path-done" part="path-done" role="status">${finished ? this.t('academy.pathDone', { path: path.title }) : nothing}</p>
      ${next === undefined ? nothing : onwards(html`<span lang=${next.language}>${next.title}</span>`, (origin) => this.openArticle(next, origin))}
      ${finished || next !== undefined || at === -1 || !isDue(path.exam) ? nothing : onwards(html`${this.t('academy.pathExam')}`, (origin) => this.openPathExam(path, origin))}
      ${certified ? renderSeeCertificate(this, weight, (origin) => this.seeCertificate(path.id, origin), 'academy.seePathCertificate') : nothing}
      ${finished ? html`<button type="button" class=${certified ? 'secondary' : weight} part="to-path" @click=${() => (at === -1 ? this.closeExam() : this.closeArticle())}>${this.t('academy.backTo', { place: path.title })}</button>` : nothing}`;
  }

  /** From an article of the path to its exam, which lies over the path. */
  private openPathExam(path: AcademyPath, origin: Element): void {
    this.articleId = undefined;
    this.reader.close();
    this.openExam(path, origin);
  }
}

if (!customElements.get('tasuke-academy')) customElements.define('tasuke-academy', TasukeAcademy);

declare global {
  interface HTMLElementTagNameMap {
    'tasuke-academy': TasukeAcademy;
  }
}
