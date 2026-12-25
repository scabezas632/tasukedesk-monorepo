import type { Accomplishment, CompanyPerson, CompanyPersonList, CompanyPersonSummary, CompanySubject, CompanySubjectList, CompanySubjectSummary } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { readCompanyPerson, readCompanySubject } from '../api/academy-api.js';
import type { WidgetApi } from '../api/widget-api.js';
import { formatDay } from '../format/dates.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { Overlay } from './academy-overlay.js';
import type { OverlayHost } from './academy-overlay.js';
import { countOf } from './academy-paths.js';
import type { AcademyHost } from './academy-paths.js';
import { isGone, LatestRead, LOADING, renderUnread } from './academy-read.js';
import type { Read } from './academy-read.js';
import { check, chevron } from './icons.js';
import { renderState } from './state-view.js';

export const companyStyles = css`
  .ways {
    display: flex;
    flex-wrap: wrap;
    gap: var(--_space-2);
  }
  /* What somebody did, one below the other. It is only read, so its title has the ink of the text: the accent is for what is pressed. */
  .did {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-1);
    padding: var(--_space-2);
  }
  .did-title {
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .did-days {
    display: flex;
    flex-wrap: wrap;
    gap: var(--_space-1) var(--_space-4);
  }
  .articles .field-error {
    padding-inline: var(--_space-2);
  }
`;

/** The two ways to see «Avance de tu empresa»: what each of its people did, or who did each path and each article. */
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
  const card = button?.closest('section');
  if (page.kind === 'error') show(page);
  else put(withPage(people, page.value));
  await host.updateComplete;
  if (button == null || button.isConnected) return;
  // The button had the focus and went with the last page, or with everything: it goes on to the first of those who came, stays with the last there is, or goes to the title.
  const rows = card?.isConnected === true ? card.querySelectorAll('li') : [];
  const row = rows[Math.min(people.items.length, rows.length - 1)];
  (row?.querySelector('button') ?? row ?? root?.querySelector('h2'))?.focus();
}

/** A row of «Avance de tu empresa» that is open in place of its list. */
export interface OpenRow<R, T> {
  /** As the list had it, so that it is named while the rest is read. */
  readonly row: R;
  readonly content: Read<T>;
}

/** What a row of it opens (ADR-0170 §10). The API says what may be known. */
abstract class RowViewer<R extends { readonly id: string }, T> extends Overlay<OpenRow<R, T>> {
  protected readonly read = new LatestRead();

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

  protected abstract ask(api: WidgetApi, row: R): Promise<T>;

  private async load(row: R): Promise<void> {
    const { api } = this.host;
    if (api === undefined) return;
    const content = await this.read.of(this.ask(api, row));
    if (content !== undefined) this.show({ row, content });
  }
}

/** What somebody of the company completed and passed. */
export class PersonViewer extends RowViewer<CompanyPersonSummary, CompanyPerson> {
  protected override ask(api: WidgetApi, { id }: CompanyPersonSummary): Promise<CompanyPerson> {
    return readCompanyPerson(api, id);
  }
}

/** Who of the company completed or passed a path or an article. */
export class SubjectViewer extends RowViewer<CompanySubjectSummary, Paged<CompanySubject>> {
  protected override ask(api: WidgetApi, { id }: CompanySubjectSummary): Promise<Paged<CompanySubject>> {
    return readCompanySubject(api, id).then(startOf);
  }

  more(): void {
    const { host, read, open } = this;
    const { api } = host;
    if (api === undefined || open?.content.kind !== 'ready') return;
    const { row } = open;
    void seeMore({ host, read, people: open.content.value, ask: (cursor) => readCompanySubject(api, row.id, cursor), show: (content) => this.show({ row, content }) });
  }
}

const dayOf = (host: AcademyHost, day: string): string => formatDay(day, host.language);
const nameOf = (host: AcademyHost, name: string | null): string => name ?? host.t('academy.nameless');
const lastOf = (host: AcademyHost, lastAt: string): TemplateResult => html`<span class="article-mark">${host.t('academy.lastProgress', { date: dayOf(host, lastAt) })}</span>`;
/** Of several facts, those there are. */
const said = (...facts: ReadonlyArray<string | false>): string => facts.filter((fact) => fact !== false).join(' · ');

/** «Completó 1 ruta y 4 artículos · Aprobó 2 exámenes»: of each, only what there is. */
function didWhat(host: AcademyHost, { pathCount, articleCount, examCount }: CompanyPersonSummary): string {
  const paths = pathCount === 1 ? host.t('academy.onePath') : host.t('academy.manyPaths', { count: String(pathCount) });
  const exams = examCount === 1 ? host.t('academy.oneExam') : host.t('academy.manyExams', { count: String(examCount) });
  const articles = countOf(host, articleCount);
  const completed = pathCount === 0 ? articles : articleCount === 0 ? paths : host.t('academy.pathsAndArticles', { paths, articles });
  return said(pathCount + articleCount > 0 && host.t('academy.didComplete', { what: completed }), examCount > 0 && host.t('academy.didPass', { what: exams }));
}

/** «Completada por 3 personas · Examen aprobado por 2 personas»: the same. */
function doneBy(host: AcademyHost, { kind, completedCount, passedCount }: Pick<CompanySubjectSummary, 'kind' | 'completedCount' | 'passedCount'>): string {
  const who = (count: number): { readonly who: string } => ({ who: count === 1 ? host.t('academy.oneWho') : host.t('academy.manyWho', { count: String(count) }) });
  return said(
    completedCount > 0 && host.t(kind === 'PATH' ? 'academy.pathCompletedBy' : 'academy.articleCompletedBy', who(completedCount)),
    passedCount > 0 && host.t('academy.examPassedBy', who(passedCount)),
  );
}

/** «Por persona» and «Por ruta y artículo». They stay whatever there is under them, so that the focus stays too. Parts `company-ways` and `company-way`. */
export function renderWays(host: AcademyHost, current: CompanyWay, see: (way: CompanyWay) => void): TemplateResult {
  const way = (of: CompanyWay, key: AcademyKey): TemplateResult =>
    html`<button type="button" class="secondary" part="company-way" aria-pressed=${of === current ? 'true' : 'false'} @click=${() => (of === current ? undefined : see(of))}>
      ${of === current ? check('') : nothing}${host.t(key)}
    </button>`;
  return html`<div class="ways" part="company-ways" role="group" aria-label=${host.t('academy.companyWays')}>${way('people', 'academy.byPerson')} ${way('subjects', 'academy.bySubject')}</div>`;
}

const renderNobody = (host: AcademyHost): TemplateResult => renderState<AcademyKey>(host, { kind: 'empty', titleKey: 'academy.noPeopleTitle', textKey: 'academy.noPeopleText', pose: 'searching' });
const renderNote = (text: string): TemplateResult => html`<p class="note" part="company-note">${text}</p>`;

/** What opens a row, from it. */
type See<R> = (row: R, origin: Element) => void;

/** A row that opens: its title, what is said of it, and the day of the last thing. */
const renderRow = <R extends { readonly lastAt: string }>(host: AcademyHost, part: string, row: R, [title, did]: readonly [string, string], see: See<R>): TemplateResult =>
  html`<li>
    <button type="button" class="article-button" part=${part} @click=${(event: Event) => see(row, event.currentTarget as Element)}>
      <span class="article-title">${title}</span> <span class="article-mark">${did}</span> ${lastOf(host, row.lastAt)}${chevron('')}
    </button>
  </li>`;

/** People in a card, with «Ver más personas» at its foot while there are more of them. Parts `more-people` and `more-error`. */
function renderPeople(host: AcademyHost, [part, label]: readonly [string, string], rows: readonly TemplateResult[], { nextCursor, loadingMore, moreError }: Paged<PeoplePage>, more: () => void): TemplateResult {
  return html`<section class="card articles untitled results" part=${part} aria-label=${label}>
    <ul>
      ${rows}
    </ul>
    ${moreError === undefined ? nothing : html`<p class="field-error" part="more-error" role="alert">${host.t(moreError)}</p>`}
    ${nextCursor === null
      ? nothing
      : html`<button type="button" class="quiet" part="more-people" aria-disabled=${loadingMore ? 'true' : 'false'} @click=${more}>${host.t(loadingMore ? 'common.loading' : 'academy.morePeople')}</button>`}
  </section>`;
}

/** Who completed or passed something, by name. Parts `company-note`, `company-people`, `person-button` and those of `renderPeople`. */
export function renderCompanyPeople(host: AcademyHost, people: Paged<CompanyPersonList>, { see, more }: { readonly see: See<CompanyPersonSummary>; readonly more: () => void }): TemplateResult {
  const { total, items } = people;
  if (items.length === 0) return renderNobody(host);
  const counted = total === 1 ? host.t('academy.onePerson') : host.t('academy.manyPeople', { count: String(total) });
  const rows = items.map((person) => renderRow(host, 'person-button', person, [nameOf(host, person.name), didWhat(host, person)], see));
  return html`${renderNote(`${counted} ${host.t('academy.othersNotListed')}`)} ${renderPeople(host, ['company-people', host.t('academy.companyProgress')], rows, people, more)}`;
}

/** The paths and the articles that somebody completed or passed. Parts `company-note`, `done-paths`, `done-articles` and `subject-button`. */
export function renderCompanySubjects(host: AcademyHost, { items }: CompanySubjectList, see: See<CompanySubjectSummary>): TemplateResult {
  if (items.length === 0) return renderNobody(host);
  const card = (kind: CompanySubjectSummary['kind'], part: string, title: AcademyKey): TemplateResult | typeof nothing =>
    renderCard(host, part, title, items.filter((item) => item.kind === kind).map((item) => renderRow(host, 'subject-button', item, [item.title, doneBy(host, item)], see)));
  return html`${renderNote(host.t('academy.subjectsNote'))} ${card('PATH', 'done-paths', 'academy.paths')} ${card('ARTICLE', 'done-articles', 'academy.articles')}`;
}

/** A card with its name over its rows; nothing without them. */
const renderCard = (host: AcademyHost, part: string, title: AcademyKey, rows: readonly TemplateResult[]): TemplateResult | typeof nothing =>
  rows.length === 0
    ? nothing
    : html`<section class="card articles results" part=${part} aria-labelledby=${`${part}-title`}>
        <h3 id=${`${part}-title`}>${host.t(title)}</h3>
        <ul>
          ${rows}
        </ul>
      </section>`;

/** Something done, or somebody who did it, with the day of each thing: only read, so there is nothing to press. */
function renderDid(host: AcademyHost, title: string, completed: AcademyKey, { completedAt, passedAt }: Pick<Accomplishment, 'completedAt' | 'passedAt'>): TemplateResult {
  const mark = (key: AcademyKey, day: string | null): TemplateResult | typeof nothing => (day === null ? nothing : html` <span class="article-mark">${check('')}${host.t(key, { date: dayOf(host, day) })}</span>`);
  return html`<li class="did" part="accomplishment" tabindex="-1">
    <span class="did-title">${title}</span> <span class="did-days">${mark(completed, completedAt)}${mark('academy.examPassedOn', passedAt)}</span>
  </li>`;
}

/** The way back to the list, which its button names. */
interface WayBack {
  readonly text: string;
  readonly leave: () => void;
}

const renderOpen = (title: string, { text, leave }: WayBack, content: TemplateResult): TemplateResult =>
  html`<div class="view">
    <button type="button" class="quiet back" part="back" @click=${leave}>${text}</button>
    <header class="head" part="header"><h2 tabindex="-1">${title}</h2></header>
    ${content}
  </div>`;

/** One of the people, in place of the list: what they did of each kind, the last one first. Parts: `back`, `header`, `person-paths`, `person-articles` and `accomplishment`. */
export function renderPerson(host: AcademyHost, viewer: PersonViewer, { row, content }: OpenRow<CompanyPersonSummary, CompanyPerson>, back: WayBack): TemplateResult {
  if (content.kind !== 'ready') return renderOpen(nameOf(host, row.name), back, renderUnread(host, content, () => viewer.retry()));
  const { name, paths, articles } = content.value;
  const card = (part: string, title: AcademyKey, completed: AcademyKey, items: readonly Accomplishment[]): TemplateResult | typeof nothing =>
    renderCard(host, part, title, items.map((item) => renderDid(host, item.title, completed, item)));
  return renderOpen(nameOf(host, name), back, html`${card('person-paths', 'academy.paths', 'academy.pathFinished', paths)} ${card('person-articles', 'academy.articles', 'academy.articleFinished', articles)}`);
}

/** One of the paths or of the articles, in place of the list: who did it, by name. Parts: `back`, `header`, `company-note`, `subject-people`, `accomplishment` and those of `renderPeople`. */
export function renderSubject(host: AcademyHost, viewer: SubjectViewer, { row, content }: OpenRow<CompanySubjectSummary, Paged<CompanySubject>>, back: WayBack): TemplateResult {
  if (content.kind !== 'ready') return renderOpen(row.title, back, renderUnread(host, content, () => viewer.retry()));
  const { value } = content;
  const completed = value.kind === 'PATH' ? 'academy.pathFinished' : 'academy.articleFinished';
  const rows = value.items.map((person) => renderDid(host, nameOf(host, person.name), completed, person));
  return renderOpen(value.title, back, html`${renderNote(`${doneBy(host, value)}. ${host.t('academy.othersNotListed')}`)} ${renderPeople(host, ['subject-people', value.title], rows, value, () => viewer.more())}`);
}
