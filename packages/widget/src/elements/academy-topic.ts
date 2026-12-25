import type { AcademyArticle, AcademySection, AcademyTopic } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { countOf, renderMark } from './academy-paths.js';
import type { AcademyHost } from './academy-paths.js';

export const topicStyles = css`
  /* Each card under the one before it, in as many columns as the page has room for: they are of very different lengths. */
  .topic-cards {
    columns: 20rem;
    column-gap: 1.25rem;
  }
  .topic-cards.single {
    columns: auto;
  }
  .topic-cards > .card {
    break-inside: avoid;
  }
  .topic-cards > .card + .card {
    margin-block-start: 1.25rem;
  }
  .titles {
    padding-block: var(--_space-1);
  }
  .titles > header {
    display: flex;
    align-items: baseline;
    gap: var(--_space-3);
    padding: var(--_space-3) var(--_space-4) var(--_space-2);
  }
  .titles > header h3 {
    flex: 1;
    min-width: 0;
    font-size: 1rem;
    overflow-wrap: anywhere;
  }
  .titles > header span {
    color: var(--_muted);
    font-size: 0.875rem;
  }
  .titles h4 {
    margin: 0;
    padding: var(--_space-3) var(--_space-4) var(--_space-1);
    border-top: 1px solid var(--_line);
    color: var(--_muted);
    font-family: var(--_font-heading);
    font-size: 0.875rem;
    font-weight: 700;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .titles ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .titles :is(li + li, header + ul) {
    border-top: 1px solid var(--_line);
  }
  .title-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-1) var(--_space-4);
    width: 100%;
    min-height: var(--_tap);
    padding: 0.625rem var(--_space-4);
    border: 0;
    background: none;
    text-align: start;
    cursor: pointer;
  }
  .title-row:hover {
    background: var(--_hover);
  }
  /* Inside the row: the rows touch each other and the edge of the card. */
  .title-row:focus-visible {
    outline-offset: -3px;
    border-radius: var(--_radius-sm);
  }
  .title-text {
    flex: 1 1 14rem;
    display: grid;
    gap: var(--_space-1);
    min-width: 0;
  }
  .title-marks {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-1) var(--_space-3);
    color: var(--_muted);
    font-size: 0.8125rem;
  }
  .title-marks:empty {
    display: none;
  }
`;

/** What opens an article, from its row. */
export type OpenRow = (article: AcademyArticle, row: Element) => void;

const IN: Readonly<Record<AcademyArticle['language'], AcademyKey>> = { es: 'academy.inSpanish', en: 'academy.inEnglish' };

/** Articles by their title, one below the other, with what `more` says of each under it, and at the end that it is in another language and what became of it. Part `article-button`. */
export function renderTitles<T extends AcademyArticle>(host: AcademyHost, articles: readonly T[], open: OpenRow, more?: (article: T) => TemplateResult): TemplateResult {
  return html`<ul>
    ${articles.map(
      (article) =>
        html`<li>
          <button type="button" class="title-row" part="article-button" data-article=${article.id} @click=${(event: Event) => open(article, event.currentTarget as Element)}>
            <span class="title-text"><span class="article-title" lang=${article.language}>${article.title}</span> ${more?.(article) ?? nothing}</span>
            <span class="title-marks">${article.language === host.language ? nothing : html`<span>${host.t(IN[article.language])}</span> `}${renderMark(host, article)}</span>
          </button>
        </li>`,
    )}
  </ul>`;
}

/** The topics inside another, which the API lists each before those inside it, by branch. */
const branchesOf = (topics: readonly AcademyTopic[]): AcademyTopic[][] =>
  topics.reduce<AcademyTopic[][]>((branches, topic) => {
    const branch = branches.at(-1);
    if (topic.depth === 1 || branch === undefined) branches.push([topic]);
    else branch.push(topic);
    return branches;
  }, []);

/** «7 artículos, 2 completados». An article may be in several of its topics: it is counted once. */
export function topicProgress(host: AcademyHost, { articles, topics }: AcademySection): string {
  const all = new Map([...articles, ...topics.flatMap((topic) => topic.articles)].map((article) => [article.id, article]));
  const completed = [...all.values()].filter(({ completion }) => completion !== null).length;
  const count = countOf(host, all.size);
  if (completed === 0) return count;
  return host.t('academy.topicProgress', { articles: count, completed: completed === 1 ? host.t('academy.oneCompleted') : host.t('academy.manyCompleted', { count: String(completed) }) });
}

/** The articles of a topic: a card for each of those inside it, with how many it has, and one for what is in none of them. Part `topic`. */
export function renderTopic(host: AcademyHost, { articles, topics }: AcademySection, name: string, open: OpenRow): TemplateResult {
  if (topics.length === 0) return html`<div class="topic-cards single"><section class="card titles" part="topic" aria-label=${name}>${renderTitles(host, articles, open)}</section></div>`;
  const branches = branchesOf(topics);
  const head = (id: string, title: string, count: number): TemplateResult => html`<header><h3 id=${id}>${title}</h3> <span>${count}</span></header>`;
  return html`<div class=${branches.length + (articles.length === 0 ? 0 : 1) === 1 ? 'topic-cards single' : 'topic-cards'}>
    ${articles.length === 0
      ? nothing
      : html`<section class="card titles" part="topic" aria-labelledby="topic-general">${head('topic-general', host.t('academy.general'), articles.length)} ${renderTitles(host, articles, open)}</section>`}
    ${branches.map(([topic, ...inside]) => (topic === undefined ? nothing : renderBranch(host, topic, inside, open, head)))}
  </div>`;
}

function renderBranch(host: AcademyHost, topic: AcademyTopic, inside: readonly AcademyTopic[], open: OpenRow, head: (id: string, title: string, count: number) => TemplateResult): TemplateResult {
  const count = new Set([topic, ...inside].flatMap(({ articles }) => articles.map(({ id }) => id))).size;
  return html`<section class="card titles" part="topic" aria-labelledby=${`topic-${topic.id}`}>
    ${head(`topic-${topic.id}`, topic.name, count)} ${topic.articles.length === 0 ? nothing : renderTitles(host, topic.articles, open)}
    ${inside.map(({ id, name, articles }) => html`<h4 id=${`topic-${id}`}>${name}</h4> ${renderTitles(host, articles, open)}`)}
  </section>`;
}
