import type { Accomplishment, CompanyPerson, CompanyPersonList, CompanyPersonSummary, CompanySubject, CompanySubjectList, CompanySubjectSummary } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { repeat } from 'lit/directives/repeat.js';
import { readCompanyPerson, readCompanySubject } from '../api/academy-api.js';
import type { WidgetApi } from '../api/widget-api.js';
import { formatDay } from '../format/dates.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { renderCrumbs } from './academy-crumbs.js';
import { WIDE } from './academy-menu.js';
import type { OverlayHost } from './academy-overlay.js';
import { countOf, coursesOf } from './academy-courses.js';
import type { AcademyHost } from './academy-courses.js';
import { isGone, LatestRead, LOADING, renderUnread } from './academy-read.js';
import type { Read } from './academy-read.js';
import { up } from './icons.js';
import { ownStyles } from './own-styles.js';
import { renderState } from './state-view.js';

export const companyStyles = css`
  /* Title and note, and beside them where both fit, the two ways to see it. */
  .company-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-3);
  }
  /* The bar that names the page is over it where the academy is narrow: the title is there for who listens, and for the focus. */
  .company-head .head h2 {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .company-crumbs {
    display: none;
  }
  /* One control of two: the one in use stands on the track, and is bold and in the accent. */
  .ways {
    display: flex;
    flex-wrap: wrap;
    gap: var(--_space-1);
    padding: var(--_space-1);
    border-radius: var(--_radius-card);
    background: var(--_status-tint);
  }
  .way {
    flex: 1 1 auto;
    min-width: 0;
    overflow-wrap: anywhere;
    min-height: var(--_tap);
    padding: var(--_space-2);
    border: 0;
    border-radius: var(--_radius-control);
    background: none;
    font-weight: 500;
    line-height: 1.35;
    cursor: pointer;
  }
  .way[aria-pressed='true'] {
    background: var(--_surface);
    box-shadow: var(--_elevation-flat);
    color: var(--_accent);
    font-weight: 700;
  }
  @media (forced-colors: active) {
    .way[aria-pressed='true'] {
      background: Highlight;
      color: HighlightText;
      forced-color-adjust: none;
    }
  }
  .company-panes ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .company-panes h3.group-title {
    margin: 0 0 var(--_space-2);
    font-size: 0.875rem;
  }
  .company-panes ul + .backdrop + h3.group-title {
    margin-top: var(--_space-4);
  }
  .backdrop {
    display: none;
  }
  /* The rows of a list are one card; the open one is a card of its own, with what it opened under it. */
  .company-row {
    border: solid var(--_line);
    border-width: 0 1px 1px;
    background: var(--_card);
  }
  .company-row:first-child,
  .company-row.open,
  .company-row.open + .company-row {
    border-top-width: 1px;
    border-start-start-radius: var(--_radius-card);
    border-start-end-radius: var(--_radius-card);
  }
  .company-row:last-child,
  .company-row.open,
  .company-row:has(+ .company-row.open) {
    border-end-start-radius: var(--_radius-card);
    border-end-end-radius: var(--_radius-card);
  }
  .company-row.open {
    overflow: hidden;
  }
  .company-row.open:not(:first-child) {
    margin-top: var(--_space-3);
  }
  .company-row.open + .company-row {
    margin-top: var(--_space-3);
  }
  .company-button {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: baseline;
    column-gap: var(--_space-3);
    width: 100%;
    min-height: var(--_tap);
    scroll-margin-block: calc(var(--tasuke-academy-top, 0px) + var(--_space-4));
    padding: 0.625rem var(--_space-4);
    border: 0;
    background: none;
    text-align: start;
    cursor: pointer;
  }
  .company-button:hover {
    background: var(--_hover);
  }
  .company-button:focus-visible {
    outline-offset: -3px;
  }
  .company-button > * {
    grid-column: 1 / -1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .company-button .article-title {
    grid-area: 1 / 1;
    font-size: 1rem;
  }
  .company-button .day {
    grid-area: 1 / 2;
    white-space: nowrap;
  }
  .company-button svg {
    grid-area: 1 / 2;
    align-self: center;
    color: var(--_muted);
  }
  .company-row.open .article-title {
    color: var(--_ink);
    font-family: var(--_font-heading);
    font-size: 1.125rem;
    font-weight: 800;
  }
  .company-row.open .day {
    display: none;
  }
  .on-wide {
    display: none;
  }
  .company-detail {
    min-width: 0;
    scroll-margin-block: calc(var(--tasuke-academy-top, 0px) + var(--_space-4));
  }
  .company-detail > h3 {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .company-detail > .state,
  .company-detail > .skeleton {
    border-top: 1px solid var(--_line);
  }
  /* Narrow, a table is one row per thing: its title, the day it was completed beside it, and under them that of the exam. */
  .done,
  .done tbody,
  .done caption {
    display: block;
    width: 100%;
  }
  .done thead {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .done tr {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    column-gap: var(--_space-3);
    padding: var(--_space-2) var(--_space-4);
    border-top: 1px solid var(--_line);
    font-size: 0.875rem;
  }
  .done td {
    min-width: 0;
    padding: 0;
    text-align: start;
    overflow-wrap: anywhere;
  }
  .done td:first-child {
    font-size: 0.9375rem;
    font-weight: 500;
  }
  .done td:nth-child(2) {
    color: var(--_muted);
    white-space: nowrap;
  }
  .done td:nth-child(3) {
    grid-column: 1 / -1;
    color: var(--_muted);
  }
  .done .dash,
  .done td:nth-child(3) .day-said {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .done .extra,
  .detail-card.all-extra {
    display: none;
  }
  .others {
    display: block;
    border-top: 1px solid var(--_line);
    padding: var(--_space-1) var(--_space-2);
  }
  .company-hint {
    display: none;
  }
  .company-button .article-mark {
    font-size: 0.875rem;
  }
  .company-panes.paged .company-row:last-child:not(.open) {
    border-end-start-radius: 0;
    border-end-end-radius: 0;
  }
  .company-foot {
    display: grid;
    justify-items: start;
    padding: var(--_space-1) var(--_space-2);
    border: solid var(--_line);
    border-width: 0 1px 1px;
    border-end-start-radius: var(--_radius-card);
    border-end-end-radius: var(--_radius-card);
    background: var(--_card);
  }
  .detail-foot {
    display: grid;
    justify-items: start;
    padding: var(--_space-1) var(--_space-2);
    border-top: 1px solid var(--_line);
  }
  .company-foot .field-error,
  .detail-foot .field-error {
    padding-inline: var(--_space-2);
  }
  /* Large text on a phone leaves no room for a day beside a title. In em: the size the customer chose counts (ADR-0175 §4). */
  @container page (width < 15em) {
    .company-button .day,
    .done td:nth-child(2) {
      white-space: normal;
    }
    .company-button .article-title,
    .company-button .day {
      grid-area: auto;
      grid-column: 1;
    }
    .done tr {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @container ${WIDE} {
    /* §10: the list and the detail take the room of the menu and of the search, and the crumbs say where they are. */
    .academy.alone {
      grid-template-columns: minmax(0, 1fr);
    }
    .academy.alone > .menu,
    .academy.alone .search {
      display: none;
    }
    .company-crumbs {
      display: block;
    }
    .company-head {
      display: flex;
      flex-wrap: wrap;
      align-items: flex-start;
      justify-content: space-between;
      gap: var(--_space-3) var(--_space-5);
    }
    .company-head .head {
      flex: 1 1 20rem;
    }
    .company-head .head h2 {
      position: static;
      width: auto;
      height: auto;
      overflow: visible;
      clip-path: none;
      white-space: normal;
      font-size: 1.75rem;
      letter-spacing: -0.01em;
    }
    .way {
      flex: none;
      padding-inline: var(--_space-4);
    }
    /* One list of two columns: the rows are items of the grid, so what one opens can stand beside them all and still follow it in the document. */
    .company-panes {
      --_beside: 1;
      display: grid;
      grid-template-columns: 21rem minmax(0, 1fr);
      grid-template-rows: repeat(var(--rows), auto) 1fr;
      column-gap: var(--_space-5);
    }
    .company-panes ul,
    .company-row {
      display: contents;
    }
    .backdrop {
      display: block;
      grid-column: 1;
      grid-row: var(--from) / var(--to);
      border-radius: var(--_radius-card);
      background: var(--_card);
      box-shadow: var(--_elevation-flat);
    }
    .company-panes h3.group-title {
      grid-column: 1;
      grid-row: var(--row);
      z-index: 1;
      margin: 0;
      padding: var(--_space-4) var(--_space-4) var(--_space-1);
    }
    .company-panes ul + .backdrop + h3.group-title,
    .company-panes .backdrop.later {
      margin-top: var(--_space-4);
    }
    .company-button {
      grid-column: 1;
      grid-row: var(--row);
      z-index: 1;
      align-content: center;
      width: auto;
      min-height: 3.75rem;
      margin-inline: var(--_space-2);
      padding: var(--_space-2) var(--_space-3);
      border-radius: var(--_radius-control);
    }
    .company-button.first {
      margin-top: var(--_space-2);
    }
    .company-button.last {
      margin-bottom: var(--_space-2);
    }
    .company-button[aria-expanded='true'] {
      background: var(--_status-tint);
    }
    .company-button .article-title,
    .company-row.open .article-title {
      grid-area: auto;
      grid-column: 1 / -1;
      color: var(--_accent);
      font-family: inherit;
      font-size: inherit;
      font-weight: 700;
    }
    .company-button .day,
    .company-button .on-narrow,
    .company-button svg {
      display: none;
    }
    .company-button .on-wide {
      display: block;
    }
    .company-foot,
    .detail-foot {
      padding-inline: 0.75rem;
    }
    .company-foot {
      grid-column: 1;
      grid-row: var(--row);
      z-index: 1;
      border: 0;
      background: none;
    }
    .company-detail,
    .company-hint {
      grid-column: 2;
      grid-row: 1 / -1;
      align-self: start;
    }
    /* It stays in sight while the list goes by, and scrolls on its own when it is taller than the window. */
    .company-detail {
      --_detail-top: calc(var(--tasuke-academy-top, 0px) + var(--_space-4));
      position: sticky;
      inset-block-start: var(--_detail-top);
      display: grid;
      align-content: start;
      gap: 0.875rem;
      max-block-size: calc(100dvh - var(--_detail-top) - var(--_space-2));
      padding: 1px;
      overflow-y: auto;
    }
    .company-detail > h3 {
      position: static;
      width: auto;
      height: auto;
      overflow: visible;
      clip-path: none;
      font-size: 1.375rem;
      overflow-wrap: anywhere;
    }
    .company-detail > .state,
    .company-detail > .skeleton {
      border-top: 0;
    }
    .company-hint {
      display: block;
      color: var(--_muted);
    }
    .detail-card {
      border-radius: var(--_radius-card);
      background: var(--_card);
      box-shadow: var(--_elevation-flat);
      overflow: hidden;
    }
    .detail-card.all-extra {
      display: block;
    }
    .done {
      display: table;
      table-layout: fixed;
      border-collapse: collapse;
    }
    .done thead {
      position: static;
      display: table-header-group;
      width: auto;
      height: auto;
      clip-path: none;
    }
    .done tbody {
      display: table-row-group;
    }
    .done tr,
    .done .extra {
      display: table-row;
      font-size: 0.9375rem;
    }
    .done th,
    .done td {
      height: var(--_tap);
      padding: 0.375rem var(--_space-2);
      text-align: start;
      vertical-align: middle;
      overflow-wrap: anywhere;
    }
    .done th {
      width: 23%;
      border-bottom: 1px solid var(--_line);
      color: var(--_muted);
      font-size: 0.875rem;
      font-weight: 700;
    }
    .done th:first-child {
      width: 52%;
    }
    .done th:last-child {
      width: 25%;
    }
    /* Without the column of the exam, the day stays under that of the other tables. */
    .done th:nth-child(2):last-child {
      width: 48%;
    }
    .done th:first-child,
    .done td:first-child {
      padding-inline-start: 1.25rem;
    }
    .done th:last-child,
    .done td:last-child {
      padding-inline-end: 1.25rem;
    }
    .done tr + tr td {
      border-top: 1px solid var(--_line);
    }
    .done td:first-child {
      font-weight: 700;
    }
    .done td:nth-child(2),
    .done td:last-child {
      color: inherit;
      white-space: normal;
    }
    .done .dash {
      position: static;
      width: auto;
      height: auto;
      clip-path: none;
      color: var(--_muted);
    }
    .done td:nth-child(3) .day-said {
      position: static;
      width: auto;
      height: auto;
      clip-path: none;
    }
    .done .on-narrow,
    .others {
      display: none;
    }
  }
`;

/** The two ways to see «Avance de tu empresa»: what each of its people did, or who did each course and each article. */
export type CompanyWay = 'people' | 'subjects';

/** People of the company, which the API gives a page at a time. */
interface PeoplePage {
  readonly items: ReadonlyArray<{ readonly id: string }>;
  readonly nextCursor: string | null;
}

/** Those read so far, and how the next page of them is doing. */
export type Paged<P extends PeoplePage> = P & {
  readonly loadingMore: boolean;
  /** Why the next page could not be read. */
  readonly moreError: AcademyKey | undefined;
};

/** The first page of them. */
export const startOf = <P extends PeoplePage>(page: P): Paged<P> => ({ ...page, loadingMore: false, moreError: undefined });

/** Another page under those there are. Somebody may come in two of them, since what people do goes on between one and the next: they are shown once. */
function withPage<P extends PeoplePage>({ items }: Paged<P>, page: P): Paged<P> {
  const shown = new Set(items.map(({ id }) => id));
  return startOf({ ...page, items: [...items, ...page.items.filter(({ id }) => !shown.has(id))] });
}

/** «Ver más personas»: the next page goes under those there are, which stay when it cannot be read, unless what it is of is no longer there. */
export async function seeMore<P extends PeoplePage>(
  { host, read, people, ask, show }: { readonly host: OverlayHost; readonly read: LatestRead; readonly people: Paged<P>; readonly ask: (cursor: string) => Promise<P>; readonly show: (content: Read<Paged<P>>) => void },
): Promise<void> {
  if (people.nextCursor === null || people.loadingMore) return;
  const put = (value: Paged<P>): void => show({ kind: 'ready', value });
  put({ ...people, loadingMore: true, moreError: undefined });
  const page = await read.of(ask(people.nextCursor));
  if (page === undefined || page.kind === 'loading') return; // they left, or the list was read again
  if (page.kind === 'error' && !isGone(page.reason)) return put({ ...people, moreError: page.reason });
  const root = host.shadowRoot;
  const button = root?.activeElement?.closest('[part~="more-people"]');
  const card = button?.closest('[data-paged]');
  if (page.kind === 'error') show(page);
  else put(withPage(people, page.value));
  await host.updateComplete;
  if (button == null || button.isConnected) return;
  // The button had the focus and went with the last page, or with everything: it goes on to the first of those who came, stays with the last there is, or goes to the row that is open, or to the title.
  // Those of this card alone: a row that is open holds a card of its own.
  const rows = card?.isConnected === true ? [...card.querySelectorAll<HTMLElement>('[data-row]')].filter((row) => row.closest('[data-paged]') === card) : [];
  const row = rows[Math.min(people.items.length, rows.length - 1)];
  (row?.querySelector('button') ?? row ?? root?.querySelector<HTMLElement>('[aria-expanded="true"][part~="subject-button"]') ?? root?.querySelector('h2'))?.focus();
}

/** What is said in place of something that is not read. */
export type Unread = Exclude<Read<unknown>, { readonly kind: 'ready' }>;

/** A row of «Avance de tu empresa» that is open. */
export interface OpenRow<R, T> {
  /** As the list had it, so that it is named while the rest is read. */
  readonly row: R;
  readonly content: Read<T>;
  /** Whether everything of a person shows where a phone would show the first of it. */
  readonly all?: boolean;
}

/** What a row of it opens (ADR-0170 §10). The API says what may be known. */
abstract class RowViewer<R extends { readonly id: string }, T> {
  open: OpenRow<R, T> | undefined;
  protected readonly read = new LatestRead();

  /** `forbidden`: the progress of the company is no longer shown to them, which the page says instead. */
  constructor(
    protected readonly host: OverlayHost,
    private readonly forbidden: (content: Unread) => void,
  ) {}

  see(row: R): void {
    this.show({ row, content: LOADING });
    void this.load(row);
  }

  /** Asks again, after a failure. */
  retry(): void {
    if (this.open !== undefined) this.see(this.open.row);
  }

  close(): void {
    this.read.drop();
    this.show(undefined);
  }

  /** Reads the open row again in the new reading language, over what it shows. */
  reread(): void {
    if (this.open !== undefined) void this.load(this.open.row);
  }

  protected abstract ask(api: WidgetApi, row: R): Promise<T>;

  protected show(open: OpenRow<R, T> | undefined): void {
    this.open = open;
    this.host.requestUpdate();
  }

  protected refuse(content: Read<T>): boolean {
    if (content.kind !== 'error' || content.reason !== 'academy.companyGone') return false;
    this.forbidden(content);
    return true;
  }

  private async load(row: R): Promise<void> {
    const { api } = this.host;
    if (api === undefined) return;
    const content = await this.read.of(this.ask(api, row));
    if (content !== undefined && !this.refuse(content)) this.show({ row, content });
  }
}

/** What somebody of the company completed and passed. */
export class PersonViewer extends RowViewer<CompanyPersonSummary, CompanyPerson> {
  protected override ask(api: WidgetApi, { id }: CompanyPersonSummary): Promise<CompanyPerson> {
    return readCompanyPerson(api, id, this.host.readingLanguage);
  }

  /** Everything they did; the focus of «Ver los otros», which goes, moves to the first of what it brought. */
  async showAll(section: Element | null): Promise<void> {
    if (this.open === undefined) return;
    this.show({ ...this.open, all: true });
    await this.host.updateComplete;
    section?.querySelectorAll<HTMLElement>('[part~="accomplishment"]')[SHOWN]?.focus();
  }
}

/** Who of the company completed or passed a course or an article. */
export class SubjectViewer extends RowViewer<CompanySubjectSummary, Paged<CompanySubject>> {
  protected override ask(api: WidgetApi, { id }: CompanySubjectSummary): Promise<Paged<CompanySubject>> {
    return readCompanySubject(api, id, undefined, this.host.readingLanguage).then(startOf);
  }

  more(): void {
    const { host, read, open } = this;
    const { api } = host;
    if (api === undefined || open?.content.kind !== 'ready') return;
    const { row } = open;
    const show = (content: Read<Paged<CompanySubject>>): void => {
      if (!this.refuse(content)) this.show({ row, content });
    };
    void seeMore({ host, read, people: open.content.value, ask: (cursor) => readCompanySubject(api, row.id, cursor, this.host.readingLanguage), show });
  }
}

const dayOf = (host: AcademyHost, day: string): string => formatDay(day, host.language);
const nameOf = (host: AcademyHost, name: string | null): string => name ?? host.t('academy.nameless');
/** Of several facts, those there are. */
const said = (facts: ReadonlyArray<string | false>, between: string): string => facts.filter((fact) => fact !== false).join(between);

/** «1 ruta, 2 cursos, 7 artículos, 2 exámenes»: of each, only what there is. */
function didWhat(host: AcademyHost, { learningPathCount, courseCount, articleCount, examCount }: CompanyPersonSummary): string {
  const paths = learningPathCount === 1 ? host.t('academy.oneLearningPath') : host.t('academy.manyLearningPaths', { count: String(learningPathCount) });
  const exams = examCount === 1 ? host.t('academy.oneExam') : host.t('academy.manyExams', { count: String(examCount) });
  return said([learningPathCount > 0 && paths, courseCount > 0 && coursesOf(host, courseCount), articleCount > 0 && countOf(host, articleCount), examCount > 0 && exams], ', ');
}

/** ADR-0177 §4: the words of each, since a path is feminine in Spanish. */
const COMPLETED_BY: Readonly<Record<CompanySubjectSummary['kind'], AcademyKey>> = { PATH: 'academy.learningPathCompletedBy', COURSE: 'academy.courseCompletedBy', ARTICLE: 'academy.articleCompletedBy' };

/** «Completado por 3 personas · Examen aprobado por 2 personas»: the same. */
function doneBy(host: AcademyHost, { kind, completedCount, passedCount }: Pick<CompanySubjectSummary, 'kind' | 'completedCount' | 'passedCount'>): string {
  const who = (count: number): { readonly who: string } => ({ who: count === 1 ? host.t('academy.oneWho') : host.t('academy.manyWho', { count: String(count) }) });
  return said(
    [completedCount > 0 && host.t(COMPLETED_BY[kind], who(completedCount)), passedCount > 0 && host.t('academy.examPassedBy', who(passedCount))],
    ' · ',
  );
}

/** «Por persona» and «Por contenido», as one control. They stay whatever there is under them, so that the focus stays too. Parts `company-ways` and `company-way`. */
function renderWays(host: AcademyHost, current: CompanyWay, see: (way: CompanyWay) => void): TemplateResult {
  const way = (of: CompanyWay, key: AcademyKey): TemplateResult =>
    html`<button type="button" class="way" part="company-way" aria-pressed=${of === current ? 'true' : 'false'} @click=${() => (of === current ? undefined : see(of))}>${host.t(key)}</button>`;
  return html`<div class="ways" part="company-ways" role="group" aria-label=${host.t('academy.companyWays')}>${way('people', 'academy.byPerson')} ${way('subjects', 'academy.bySubject')}</div>`;
}

/** What says who is listed: nothing until it is read, nor with nobody. */
function noteOf(host: AcademyHost, way: CompanyWay, content: Read<CompanyPersonList | CompanySubjectList>): string | undefined {
  if (content.kind !== 'ready' || content.value.items.length === 0) return undefined;
  if (way === 'subjects') return host.t('academy.subjectsNote');
  const { total } = content.value as CompanyPersonList;
  const counted = total === 1 ? host.t('academy.onePerson') : host.t('academy.manyPeople', { count: String(total) });
  return `${counted} ${host.t('academy.othersNotListed')}`;
}

/** The crumbs where there is room, and the title of the page with who is listed and the two ways to see them. Parts `header` and `company-note`, and those of `renderCrumbs` and `renderWays`. */
export function renderCompanyHead(
  host: AcademyHost,
  { way, content, home, see }: { readonly way: CompanyWay; readonly content: Read<CompanyPersonList | CompanySubjectList>; readonly home: () => void; readonly see: (way: CompanyWay) => void },
): TemplateResult {
  const [title, note] = [host.t('academy.companyProgress'), noteOf(host, way, content)];
  return html`<div class="company-crumbs">${renderCrumbs(host, { home, place: undefined, current: title })}</div>
    <div class="company-head">
      <header class="head" part="header">
        <h2 tabindex="-1">${title}</h2>
        ${note === undefined ? nothing : html`<p class="note" part="company-note">${note}</p>`}
      </header>
      ${renderWays(host, way, see)}
    </div>`;
}

const renderNobody = (host: AcademyHost): TemplateResult => renderState<AcademyKey>(host, { kind: 'empty', titleKey: 'academy.noPeopleTitle', textKey: 'academy.noPeopleText', pose: 'searching' });

/** «Ver más personas» at the foot of a card, with why the last time failed; nothing once all of them came. Parts `more-people` and `more-error`. */
function renderMore(host: AcademyHost, { nextCursor, loadingMore, moreError }: Paged<PeoplePage>, more: () => void): TemplateResult | typeof nothing {
  if (nextCursor === null && moreError === undefined) return nothing;
  return html`${moreError === undefined ? nothing : html`<p class="field-error" part="more-error" role="alert">${host.t(moreError)}</p>`}
  ${nextCursor === null
    ? nothing
    : html`<button type="button" class="quiet" part="more-people" aria-disabled=${loadingMore ? 'true' : 'false'} @click=${more}>${host.t(loadingMore ? 'common.loading' : 'academy.morePeople')}</button>`}`;
}

/** A day of a thing done, or «–», which is said «Sin fecha». */
const renderDay = (host: AcademyHost, day: string | null): TemplateResult =>
  day === null ? html`<span class="dash" aria-hidden="true">–</span><span class="visually-hidden">${host.t('academy.noDay')}</span>` : html`<span class="day-said">${dayOf(host, day)}</span>`;

interface Line {
  readonly title: string;
  readonly completedAt: string | null;
  readonly passedAt: string | null;
}

/** A card with what was done, or who did it, and the day of each thing: only read. `from`: how many of them came before, of which a phone shows the first six. `exams`: a path has none (ADR-0177 §3). */
function renderTable(
  host: AcademyHost,
  [part, first]: readonly [string, AcademyKey],
  lines: readonly Line[],
  { from, hidden, exams = true, foot = nothing }: { readonly from: number; readonly hidden: number; readonly exams?: boolean; readonly foot?: TemplateResult | typeof nothing },
): TemplateResult {
  const extra = (at: number): boolean => from + at >= hidden;
  return html`<div class=${lines.length > 0 && extra(0) ? 'detail-card all-extra' : 'detail-card'} part=${part} data-paged>
    <table class="done" role="table">
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">${host.t(first)}</th>
          <th scope="col" role="columnheader">${host.t('academy.completed')}</th>
          ${exams ? html`<th scope="col" role="columnheader">${host.t('academy.examPassedColumn')}</th>` : nothing}
        </tr>
      </thead>
      <tbody role="rowgroup">
        ${lines.map(
          ({ title, completedAt, passedAt }, at) =>
            html`<tr role="row" class=${extra(at) ? 'extra' : ''} part="accomplishment" data-row tabindex="-1">
              <td role="cell">${title}</td>
              <td role="cell">${renderDay(host, completedAt)}</td>
              ${exams ? html`<td role="cell">${renderDay(host, passedAt)}${passedAt === null ? nothing : html`<span class="on-narrow" aria-hidden="true">${host.t('academy.examPassedOn', { date: dayOf(host, passedAt) })}</span>`}</td>` : nothing}
            </tr>`,
        )}
      </tbody>
    </table>
    ${foot === nothing ? nothing : html`<div class="detail-foot">${foot}</div>`}
  </div>`;
}

/** What a phone shows of a person before «Ver los otros»: it never hides only one. */
const SHOWN = 6;

function renderPerson(host: AcademyHost, viewer: PersonViewer, { learningPaths, courses, articles }: CompanyPerson, all: boolean): TemplateResult {
  const count = learningPaths.length + courses.length + articles.length;
  const hidden = all || count <= SHOWN + 1 ? count : SHOWN;
  const table = (part: string, title: AcademyKey, items: readonly Accomplishment[], from: number, exams = true): TemplateResult | typeof nothing =>
    items.length === 0 ? nothing : renderTable(host, [part, title], items, { from, hidden, exams });
  return html`${table('person-learning-paths', 'academy.learningPaths', learningPaths, 0, false)} ${table('person-courses', 'academy.courses', courses, learningPaths.length)}
  ${table('person-articles', 'academy.articles', articles, learningPaths.length + courses.length)}
  ${hidden === count ? nothing : html`<span class="others"><button type="button" class="quiet" part="show-others" @click=${(event: Event) => void viewer.showAll((event.currentTarget as Element).closest('section'))}>${host.t('academy.showOthers', { count: String(count - hidden) })}</button></span>`}`;
}

/** Parts `company-detail` and those of its table, or `state` and `skeleton`. */
function renderDetail(host: AcademyHost, title: string, content: TemplateResult): TemplateResult {
  return html`<section id="company-detail" class="company-detail" part="company-detail" aria-labelledby="company-detail-title">
    <h3 id="company-detail-title">${title}</h3>
    ${content}
  </section>`;
}

/** Why what a row opened is not there; asking again leaves the focus on the row, which stays. */
function renderNotRead(host: AcademyHost, content: Unread, retry: () => void): TemplateResult {
  return renderUnread(host, content, () => {
    host.shadowRoot?.querySelector<HTMLElement>('.company-button[aria-expanded="true"]')?.focus();
    retry();
  });
}

function renderPersonDetail(host: AcademyHost, viewer: PersonViewer, { row, content, all }: OpenRow<CompanyPersonSummary, CompanyPerson>): TemplateResult {
  if (content.kind !== 'ready') return renderDetail(host, nameOf(host, row.name), renderNotRead(host, content, () => viewer.retry()));
  return renderDetail(host, nameOf(host, content.value.name), renderPerson(host, viewer, content.value, all === true));
}

function renderSubjectDetail(host: AcademyHost, viewer: SubjectViewer, { row, content }: OpenRow<CompanySubjectSummary, Paged<CompanySubject>>): TemplateResult {
  if (content.kind !== 'ready') return renderDetail(host, row.title, renderNotRead(host, content, () => viewer.retry()));
  const { value } = content;
  const lines = value.items.map(({ name, completedAt, passedAt }) => ({ title: nameOf(host, name), completedAt, passedAt }));
  const foot = renderMore(host, value, () => viewer.more());
  return renderDetail(host, value.title, renderTable(host, ['subject-people', 'academy.people'], lines, { from: 0, hidden: lines.length, exams: value.kind !== 'PATH', foot }));
}

/** A row of the list: what it shows narrow and wide, and what it opened, when it is the open one. */
interface Listed {
  readonly id: string;
  readonly title: string;
  readonly day: string;
  readonly said: TemplateResult;
  readonly detail: TemplateResult | undefined;
  readonly see: (origin: Element) => void;
}

/** The rows of one card, under its name when it has one. */
interface Group {
  readonly part: string;
  readonly title: AcademyKey | undefined;
  readonly rows: readonly Listed[];
}

/**
 * The list and what is open in it, seen together. The detail follows its row in the document in both layouts; where both fit, the grid stands it beside them all, so each thing of the list says
 * in which row of the grid it goes. Parts `company-hint` and those of the rows.
 */
function renderPanes(host: AcademyHost, part: string, groups: readonly Group[], foot: TemplateResult | typeof nothing): TemplateResult {
  let row = 1;
  const rendered = groups.map(({ part: card, title, rows }, at) => {
    const from = row;
    const heading = title === undefined ? undefined : row++;
    const first = row;
    row += rows.length;
    const to = at === groups.length - 1 && foot !== nothing ? row + 1 : row;
    const titled = `${card}-title`;
    return html`<div class=${at === 0 ? 'backdrop' : 'backdrop later'} ${ownStyles({ '--from': from, '--to': to })} aria-hidden="true"></div>
      ${title === undefined ? nothing : html`<h3 id=${titled} class="group-title" ${ownStyles({ '--row': heading ?? from })}>${host.t(title)}</h3>`}
      <ul role="list" part=${card} aria-labelledby=${title === undefined ? nothing : titled} aria-label=${title === undefined ? host.t('academy.companyProgress') : nothing}>
        ${repeat(
          rows,
          ({ id }) => id,
          (listed, n) => html`<li role="listitem" class=${listed.detail === undefined ? 'company-row' : 'company-row open'} data-row>
            <button
              type="button"
              class=${['company-button', n === 0 && title === undefined && 'first', n === rows.length - 1 && foot === nothing && 'last', n === rows.length - 1 && title !== undefined && 'last'].filter(Boolean).join(' ')}
              part=${part}
              ${ownStyles({ '--row': first + n })}
              aria-expanded=${listed.detail === undefined ? 'false' : 'true'}
              aria-controls=${listed.detail === undefined ? nothing : 'company-detail'}
              @click=${(event: Event) => listed.see(event.currentTarget as Element)}
            >
              <span class="article-title">${listed.title}</span> <span class="article-mark day on-narrow">${listed.day}</span> ${listed.said}${listed.detail === undefined ? nothing : up('')}
            </button>
            ${listed.detail ?? nothing}
          </li>`,
        )}
      </ul>`;
  });
  const footRow = row;
  if (foot !== nothing) row += 1;
  const open = groups.some(({ rows }) => rows.some(({ detail }) => detail !== undefined));
  return html`<div class=${foot === nothing ? 'company-panes' : 'company-panes paged'} ${ownStyles({ '--rows': row - 1 })} data-paged>
    ${rendered} ${foot === nothing ? nothing : html`<div class="company-foot" ${ownStyles({ '--row': footRow })}>${foot}</div>`}
    ${open ? nothing : html`<p class="company-hint" part="company-hint">${host.t('academy.pickFromList')}</p>`}
  </div>`;
}

/** What opens a row, from it. */
type See<R> = (row: R, origin: Element) => void;

/** Who completed or passed something, by name. Parts `company-people`, `person-button`, `person-learning-paths`, `person-courses`, `person-articles`, `show-others`, `accomplishment` and those of `renderPanes` and `renderMore`. */
export function renderCompanyPeople(host: AcademyHost, people: Paged<CompanyPersonList>, viewer: PersonViewer, { see, more }: { readonly see: See<CompanyPersonSummary>; readonly more: () => void }): TemplateResult {
  const { items } = people;
  if (items.length === 0) return renderNobody(host);
  const rows = items.map((person): Listed => {
    const day = dayOf(host, person.lastAt);
    return {
      id: person.id,
      title: nameOf(host, person.name),
      day,
      said: html`<span class="article-mark on-wide">${host.t('academy.lastProgress', { date: day })}</span> <span class="article-mark row-what on-narrow">${didWhat(host, person)}</span>`,
      detail: viewer.open?.row.id === person.id ? renderPersonDetail(host, viewer, viewer.open) : undefined,
      see: (origin) => see(person, origin),
    };
  });
  return renderPanes(host, 'person-button', [{ part: 'company-people', title: undefined, rows }], renderMore(host, people, more));
}

/** The paths, the courses and the articles that somebody completed or passed. Parts `done-learning-paths`, `done-courses`, `done-articles`, `subject-button`, `subject-people`, `accomplishment` and those of `renderPanes` and `renderMore`. */
export function renderCompanySubjects(host: AcademyHost, { items }: CompanySubjectList, viewer: SubjectViewer, see: See<CompanySubjectSummary>): TemplateResult {
  if (items.length === 0) return renderNobody(host);
  const group = (kind: CompanySubjectSummary['kind'], part: string, title: AcademyKey): Group => ({
    part,
    title,
    rows: items
      .filter((item) => item.kind === kind)
      .map((item): Listed => ({
        id: item.id,
        title: item.title,
        day: dayOf(host, item.lastAt),
        said: html`<span class="article-mark">${doneBy(host, item)}</span>`,
        detail: viewer.open?.row.id === item.id ? renderSubjectDetail(host, viewer, viewer.open) : undefined,
        see: (origin) => see(item, origin),
      })),
  });
  const groups = [group('PATH', 'done-learning-paths', 'academy.learningPaths'), group('COURSE', 'done-courses', 'academy.courses'), group('ARTICLE', 'done-articles', 'academy.articles')];
  return renderPanes(host, 'subject-button', groups.filter(({ rows }) => rows.length > 0), nothing);
}

/** The first row of the list, as it is drawn: the one that opens by itself where both fit. */
export const firstOf = (items: ReadonlyArray<CompanySubjectSummary>): CompanySubjectSummary | undefined => items.find(({ kind }) => kind === 'PATH') ?? items.find(({ kind }) => kind === 'COURSE') ?? items[0];
