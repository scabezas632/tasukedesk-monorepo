import type { Accomplishment, CompanyPerson, CompanyPersonList, CompanyPersonSummary } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { readCompanyPerson } from '../api/academy-api.js';
import { formatDay } from '../format/dates.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { Overlay } from './academy-overlay.js';
import { countOf } from './academy-paths.js';
import type { AcademyHost } from './academy-paths.js';
import { isGone, LatestRead, LOADING } from './academy-read.js';
import type { Read } from './academy-read.js';
import { check, chevron } from './icons.js';
import { renderState } from './state-view.js';

export const companyStyles = css`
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

/** The people of the company read so far, and how the next page of them is doing. */
export interface CompanyPeople {
  /** All of them, read or not. */
  readonly total: number;
  readonly items: readonly CompanyPersonSummary[];
  readonly nextCursor: string | null;
  readonly loadingMore: boolean;
  /** Why the next page could not be read. */
  readonly moreError: AcademyKey | undefined;
}

/** The first page of them. */
export const startOf = (page: CompanyPersonList): CompanyPeople => ({ ...page, loadingMore: false, moreError: undefined });

/** Another page under those there are. Somebody may come in two of them, since what people do goes on between one and the next: they are shown once. */
export function withPage({ items }: CompanyPeople, page: CompanyPersonList): CompanyPeople {
  const shown = new Set(items.map(({ id }) => id));
  return startOf({ ...page, items: [...items, ...page.items.filter(({ id }) => !shown.has(id))] });
}

/** Somebody of the company, open in place of the list of its people. */
export interface OpenPerson {
  readonly id: string;
  /** Known from the list, so it is said while the rest is read; `null` when their product sends none. */
  readonly name: string | null;
  readonly content: Read<CompanyPerson>;
}

/** What somebody of the company completed and passed (ADR-0170 §10). The API says what may be known of them. */
export class PersonViewer extends Overlay<OpenPerson> {
  private readonly read = new LatestRead();

  see({ id, name }: Pick<OpenPerson, 'id' | 'name'>): void {
    this.show({ id, name, content: LOADING });
    void this.load();
  }

  /** Asks again, after a failure. */
  retry(): void {
    if (this.open !== undefined) this.see(this.open);
  }

  close(): void {
    this.read.drop();
    this.show(undefined);
  }

  private async load(): Promise<void> {
    const [{ api }, { open }] = [this.host, this];
    if (api === undefined || open === undefined) return;
    const content = await this.read.of(readCompanyPerson(api, open.id));
    if (content !== undefined) this.show({ ...open, content });
  }
}

const dayOf = (host: AcademyHost, day: string): string => formatDay(day, host.language);
const nameOf = (host: AcademyHost, name: string | null): string => name ?? host.t('academy.nameless');

/** «Completó 1 ruta y 4 artículos · Aprobó 2 exámenes»: of each, only what there is. */
function didWhat(host: AcademyHost, { pathCount, articleCount, examCount }: CompanyPersonSummary): string {
  const paths = pathCount === 1 ? host.t('academy.onePath') : host.t('academy.manyPaths', { count: String(pathCount) });
  const exams = examCount === 1 ? host.t('academy.oneExam') : host.t('academy.manyExams', { count: String(examCount) });
  const articles = countOf(host, articleCount);
  const completed = pathCount === 0 ? articles : articleCount === 0 ? paths : host.t('academy.pathsAndArticles', { paths, articles });
  return [
    ...(pathCount + articleCount === 0 ? [] : [host.t('academy.didComplete', { what: completed })]),
    ...(examCount === 0 ? [] : [host.t('academy.didPass', { what: exams })]),
  ].join(' · ');
}

export interface PeopleActions {
  readonly see: (person: CompanyPersonSummary, row: Element) => void;
  readonly more: () => void;
}

/** «Avance de tu empresa»: who completed or passed something, by name. Parts `company-note`, `company-people`, `person-button`, `more-people` and `more-error`. */
export function renderCompanyPeople(host: AcademyHost, people: CompanyPeople, { see, more }: PeopleActions): TemplateResult {
  const { total, items, nextCursor, loadingMore, moreError } = people;
  if (items.length === 0) return renderState<AcademyKey>(host, { kind: 'empty', titleKey: 'academy.noPeopleTitle', textKey: 'academy.noPeopleText', pose: 'searching' });
  const counted = total === 1 ? host.t('academy.onePerson') : host.t('academy.manyPeople', { count: String(total) });
  return html`<p class="note" part="company-note">${counted} ${host.t('academy.othersNotListed')}</p>
    <section class="card articles untitled results" part="company-people" aria-label=${host.t('academy.companyProgress')}>
      <ul>
        ${items.map(
          (person) =>
            html`<li>
              <button type="button" class="article-button" part="person-button" @click=${(event: Event) => see(person, event.currentTarget as Element)}>
                <span class="article-title">${nameOf(host, person.name)}</span> <span class="article-mark">${didWhat(host, person)}</span>
                <span class="article-mark">${host.t('academy.lastProgress', { date: dayOf(host, person.lastAt) })}</span>${chevron('')}
              </button>
            </li>`,
        )}
      </ul>
      ${moreError === undefined ? nothing : html`<p class="field-error" part="more-error" role="alert">${host.t(moreError)}</p>`}
      ${nextCursor === null
        ? nothing
        : html`<button type="button" class="quiet" part="more-people" aria-disabled=${loadingMore ? 'true' : 'false'} @click=${more}>${host.t(loadingMore ? 'common.loading' : 'academy.morePeople')}</button>`}
    </section>`;
}

/** One of them, in place of the list. Parts: `back`, `header`, `person-paths`, `person-articles` and `accomplishment`. */
export function renderPerson(host: AcademyHost, viewer: PersonViewer, { name, content }: OpenPerson, { text, leave }: { readonly text: string; readonly leave: () => void }): TemplateResult {
  return html`<div class="view">
    <button type="button" class="quiet back" part="back" @click=${leave}>${text}</button>
    <header class="head" part="header"><h2 tabindex="-1">${nameOf(host, content.kind === 'ready' ? content.value.name : name)}</h2></header>
    ${renderContent(host, viewer, content)}
  </div>`;
}

function renderContent(host: AcademyHost, viewer: PersonViewer, content: Read<CompanyPerson>): TemplateResult {
  if (content.kind === 'loading') return renderState<AcademyKey>(host, { kind: 'loading', shape: 'list' });
  if (content.kind === 'error') return renderState<AcademyKey>(host, { kind: 'error', textKey: content.reason, ...(isGone(content.reason) ? { pose: 'searching' } : { retry: () => viewer.retry() }) });
  const { paths, articles } = content.value;
  return html`${renderAccomplishments(host, 'person-paths', 'academy.paths', 'academy.pathFinished', paths)} ${renderAccomplishments(host, 'person-articles', 'academy.articles', 'academy.articleFinished', articles)}`;
}

/** What they did of one kind, the last one first; nothing when there is none. */
function renderAccomplishments(host: AcademyHost, part: string, title: AcademyKey, completed: AcademyKey, items: readonly Accomplishment[]): TemplateResult | typeof nothing {
  if (items.length === 0) return nothing;
  const mark = (key: AcademyKey, day: string | null) => (day === null ? nothing : html` <span class="article-mark">${check('')}${host.t(key, { date: dayOf(host, day) })}</span>`);
  return html`<section class="card articles results" part=${part} aria-labelledby=${`${part}-title`}>
    <h3 id=${`${part}-title`}>${host.t(title)}</h3>
    <ul>
      ${items.map(
        (item) =>
          html`<li class="did" part="accomplishment">
            <span class="did-title">${item.title}</span> <span class="did-days">${mark(completed, item.completedAt)}${mark('academy.examPassedOn', item.passedAt)}</span>
          </li>`,
      )}
    </ul>
  </section>`;
}
