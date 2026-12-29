import type { AcademyArticle, AcademyCourse, AcademySection } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { WIDE } from './academy-menu.js';
import { countOf, renderLanguage, renderSections } from './academy-courses.js';
import type { AcademyHost } from './academy-courses.js';
import { check } from './icons.js';

export const articlePageStyles = css`
  .reading-page {
    flex: 1;
    display: flex;
    flex-direction: column;
  }
  .view.article-view.reading {
    width: 100%;
    max-width: calc(70ch + 4 * var(--_space-4));
    margin-inline: auto;
    align-content: start;
    align-items: start;
  }
  .reading-main,
  .reading-aside {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-4);
    min-width: 0;
  }
  .reading-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--_space-1) var(--_space-4);
  }
  .reading-about {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-1) var(--_space-3);
  }
  .reading-about .length {
    display: flex;
    align-items: center;
    gap: var(--_space-1);
    font-size: 0.875rem;
  }
  .reading-about .length svg {
    flex: none;
    width: 1.125rem;
    height: 1.125rem;
  }
  .step-count {
    color: var(--_muted);
    font-size: 0.875rem;
    font-weight: 600;
  }
  .reading-main > .card,
  .reading-main > .closing > * {
    --_sheet: var(--_space-4);
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: var(--_space-3);
    min-width: 0;
    padding: var(--_sheet);
  }
  /* Nothing to say yet: it is there for what it will announce, and takes no room, not even the space between two cards. */
  .reading-main > .bare {
    position: absolute;
  }
  .reading-main > .closing {
    gap: 0;
    padding: 0;
  }
  /* One card in two halves: neither half is a card of its own. */
  .reading-main > .closing > .question,
  .reading-main > .closing > .completion {
    border: 0;
    border-radius: 0;
    background: none;
    box-shadow: none;
  }
  .reading-main > .closing > .question + .completion {
    border-top: 1px solid var(--_line);
  }
  .closing .question,
  .read-foot .question {
    margin: 0;
  }
  .closing .due,
  .due {
    display: grid;
    gap: var(--_space-2);
    justify-items: start;
  }
  .closing .question-actions,
  .read-foot .question-actions {
    display: flex;
    flex-wrap: wrap;
  }
  /* As wide as they may be with «Ayuda» beside them on the narrowest phone. */
  .question-actions .secondary {
    min-width: 3.5rem;
  }
  /* The course beside the article; where there is no room the crumbs and the step say it. Two classes and the view's, as the article's own cards are laid out by it. */
  .view.reading > .course-card {
    display: none;
    gap: 0;
    padding: var(--_space-3) var(--_space-2);
  }
  .course-card > .quiet {
    justify-self: start;
    text-align: start;
    text-decoration: none;
    font-weight: 700;
  }
  .course-card-progress {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-2);
    margin-bottom: var(--_space-3);
    padding-inline: var(--_space-2);
    color: var(--_muted);
    font-size: 0.875rem;
    font-weight: 600;
  }
  .course-card ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* The sections in the card beside the article: smaller titles, and that of the article in the ink (ADR-0177 §2). */
  .course-card .course-section-head {
    margin-bottom: var(--_space-1);
    padding-inline: var(--_space-3);
  }
  .course-card .course-section-title {
    color: var(--_muted);
    font-size: 0.875rem;
  }
  .course-card [aria-current] > .course-section-head > .course-section-title {
    color: var(--_ink);
  }
  .course-card .course-section + .course-section,
  .course-card .course-section + ol {
    margin-top: var(--_space-3);
  }
  .side-step {
    --_mark: 1.75rem;
    display: grid;
    grid-template-columns: var(--_mark) minmax(0, 1fr);
    align-items: center;
    gap: var(--_space-3);
    width: 100%;
    min-height: var(--_tap);
    padding: var(--_space-1) var(--_space-3);
    border: 0;
    border-radius: var(--_radius-control);
    background: none;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .side-step:hover {
    background: var(--_hover);
  }
  .side-step[aria-current] {
    background: var(--_status-tint);
    font-weight: 700;
  }
  .side-step[aria-current] .stage-mark {
    border-color: var(--_ink);
    background: var(--_ink);
    color: var(--_card);
  }
  .view.reading > .more-of {
    gap: 0;
    padding: 0;
    overflow: hidden;
  }
  .more-of h3 {
    padding: var(--_space-3) var(--_space-4);
    font-size: 1rem;
    border-bottom: 1px solid var(--_line);
  }
  .more-of ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .more-of li {
    border-bottom: 1px solid var(--_line);
  }
  .more-of .article-button {
    border-radius: 0;
    padding-inline: var(--_space-4);
  }
  .more-of .quiet {
    margin: var(--_space-1) var(--_space-4);
    padding: 0;
  }
  /* What takes the focus is never left behind the bar. */
  .reading-page .reading :is(a, button, input, video, [tabindex]) {
    scroll-margin-block-end: 11rem;
  }
  /* Where the academy is narrow the question closes the article, and only the button sticks. */
  .read-foot {
    display: contents;
  }
  .read-foot .question {
    display: grid;
    gap: var(--_space-2);
    margin: 0 var(--_space-4) var(--_space-4);
    padding: var(--_space-4);
  }
  .read-actions {
    position: sticky;
    inset-block-end: max(var(--_space-2), env(safe-area-inset-bottom, 0px));
    z-index: 1;
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    column-gap: var(--_space-2);
    padding: var(--_space-3) var(--_space-4);
    border-radius: var(--_radius-card);
    background: var(--_card);
    box-shadow: var(--_elevation-raised), var(--_elevation-flat);
  }
  .read-actions > button {
    grid-row: 3;
  }
  .read-actions .action {
    width: 100%;
  }
  .read-actions .action:first-child {
    grid-column: 1 / -1;
  }
  .read-actions :is(.note, .field-error) {
    grid-area: 2 / 1 / auto / -1;
    margin-block-end: var(--_space-2);
    text-align: center;
  }
  .read-actions .field-error {
    grid-row: 1;
  }
  /* Its icon says it where there is no room for the word. */
  .read-previous {
    min-width: var(--_tap);
    padding-inline: var(--_space-3);
  }
  @container ${WIDE} {
    .view.article-view.reading.with-aside {
      grid-template-columns: minmax(0, 1fr) 19.5rem;
      max-width: 72rem;
      column-gap: 2rem;
    }
    .view.reading h2 {
      font-size: 1.625rem;
    }
    .reading-main > article.card {
      --_sheet: 2rem;
    }
    .view.reading > .course-card {
      display: grid;
    }
    .reading-main > .closing {
      grid-template-columns: repeat(auto-fit, minmax(min(18rem, 100%), 1fr));
      align-items: stretch;
    }
    .reading-main > .closing > .question + .completion {
      border-top: 0;
      border-inline-start: 1px solid var(--_line);
    }
    .read-foot {
      position: sticky;
      inset-block-end: max(var(--_space-2), env(safe-area-inset-bottom, 0px));
      z-index: 1;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: var(--_space-3) var(--_space-5);
      padding: var(--_space-3) max(var(--_space-4), (100% - 68rem) / 2);
      border-radius: var(--_radius-card);
      background: var(--_card);
      box-shadow: var(--_elevation-raised), var(--_elevation-flat);
    }
    .read-foot .question {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--_space-3);
      margin: 0;
      padding: 0;
      box-shadow: none;
    }
    .read-actions {
      position: static;
      flex: 1;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: flex-end;
      gap: var(--_space-2);
      padding: 0;
      background: none;
      box-shadow: none;
    }
    .question-actions .secondary {
      min-width: 5.5rem;
    }
    .read-actions .action {
      order: 1;
      width: auto;
    }
    .read-actions :is(.note, .field-error) {
      margin: 0;
      text-align: end;
    }
    .read-actions .note {
      flex: 0 1 17rem;
    }
    .read-previous {
      margin-inline-end: auto;
    }
    .read-previous .visually-hidden.word {
      position: static;
      width: auto;
      height: auto;
      overflow: visible;
      clip-path: none;
    }
  }
`;

/** The step of a course that is on screen, by its place in it, from 1. */
export interface CourseCard {
  readonly course: AcademyCourse;
  readonly articleId: string;
  /** To the page of the course, to another of its articles, or to its exam. */
  readonly see: () => void;
  readonly open: (article: AcademyArticle) => void;
  readonly take: (origin: Element) => void;
}

/** The course of the article, beside it: how far the customer is and every step, which the order guides and never blocks. Parts `course-card`, `course-link` and `course-step`. */
export function renderCourseCard(host: AcademyHost, { course, articleId, see, open, take }: CourseCard): TemplateResult {
  const { title, articles, completedCount, exam } = course;
  const step = (mark: TemplateResult | number, name: TemplateResult, current: boolean, go: (origin: Element) => void, article?: string): TemplateResult =>
    html`<li>
      <button type="button" class="side-step" part="course-step" data-article=${article ?? nothing} aria-current=${current ? 'step' : nothing} @click=${(event: Event) => go(event.currentTarget as Element)}>
        <span class="stage-mark" aria-hidden="true">${mark}</span> <span>${name}</span>
      </button>
    </li>`;
  const done = html`<span class="visually-hidden">${host.t('academy.completed')}</span>`;
  const steps = articles.map((article, index) => {
    const current = article.id === articleId;
    const completed = article.completion !== null;
    return step(
      completed && !current ? check('') : index + 1,
      html`<span lang=${article.language}>${article.title}</span> ${renderLanguage(host, article.language)} ${completed && !current ? done : nothing}`,
      current,
      () => open(article),
      article.id,
    );
  });
  const last = exam === null ? nothing : step(exam.passedAt === null ? articles.length + 1 : check(''), html`${host.t('academy.exam')} ${exam.passedAt === null ? nothing : done}`, false, take);
  return html`<aside class="card course-card reading-aside" part="course-card" aria-label=${title}>
    <button type="button" class="quiet" part="course-link" lang=${course.language} @click=${see}>${title}</button>
    <p class="course-card-progress">
      <progress part="progress" aria-hidden="true" value=${completedCount} max=${articles.length}></progress> ${host.t('academy.courseProgress', { done: String(completedCount), count: String(articles.length) })}
    </p>
    ${course.sections.length === 0
      ? html`<ol>
          ${steps} ${last}
        </ol>`
      : html`${renderSections(host, course, steps, (items, labelledBy) => html`<ol aria-labelledby=${labelledBy}>${items}</ol>`, 'side', articleId)}
        ${exam === null ? nothing : html`<ol>${last}</ol>`}`}
  </aside>`;
}

/** How many other articles of its topic are offered beside one that is read outside a course. */
const OTHERS_SHOWN = 4;

/** Whether a section has an article. */
export const hasArticle = (section: AcademySection, articleId: string): boolean => [section.articles, ...section.topics.map(({ articles }) => articles)].some((list) => list.some(({ id }) => id === articleId));

/** «Más de {topic}»: other articles of the topic of the one read, those of its own subtopic first, and the way to all of them. Parts `more`, `article-button` and `see-topic`. */
export function renderMore(host: AcademyHost, section: AcademySection, articleId: string, label: string, open: (article: AcademyArticle, row: Element) => void, see: () => void): TemplateResult | typeof nothing {
  const lists = [section.articles, ...section.topics.map(({ articles }) => articles)];
  const own = lists.find((list) => list.some(({ id }) => id === articleId)) ?? [];
  const all = new Map([own, ...lists].flat().map((article) => [article.id, article]));
  const count = all.size;
  all.delete(articleId);
  if (all.size === 0) return nothing;
  return html`<aside class="card more-of reading-aside" part="more" aria-labelledby="more-title">
    <h3 id="more-title">${host.t('academy.moreOf', { topic: label })}</h3>
    <ul>
      ${[...all.values()].slice(0, OTHERS_SHOWN).map(
        (article) =>
          html`<li>
            <button type="button" class="article-button" part="article-button" data-article=${article.id} lang=${article.language} @click=${(event: Event) => open(article, event.currentTarget as Element)}>
              <span class="article-title">${article.title}</span> ${renderLanguage(host, article.language)}
            </button>
          </li>`,
      )}
    </ul>
    <button type="button" class="quiet" part="see-topic" @click=${see}>${host.t('academy.seeAll', { articles: countOf(host, count) })}</button>
  </aside>`;
}
