import type { AcademyCourseSummary, ExcerptPiece, FoundArticle, FoundCourse } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { formatClock } from '../format/clock.js';
import { renderLanguage, renderLength, renderMark, withTitle } from './academy-courses.js';
import type { AcademyHost } from './academy-courses.js';
import { renderCourseCard } from './academy-cover.js';
import { WIDE } from './academy-menu.js';
import type { Found } from './academy-search.js';
import { chevron, film, page } from './icons.js';

/** What a search of a portal finds (ADR-0187): the courses, and the articles with where each of them is. */
export const foundStyles = css`
  .cover-page .cover-head .found-head .head h2 {
    font-size: 1.5rem;
    line-height: 1.15;
    letter-spacing: -0.02em;
  }
  @container ${WIDE} {
    .cover-page .cover-head .found-head .head h2 {
      font-size: 2rem;
    }
  }
  .found-row {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-2) var(--_space-4);
    width: 100%;
    padding: var(--_space-4);
    border: 0;
    background: none;
    text-align: start;
    cursor: pointer;
  }
  .found-row:hover {
    background: var(--_hover);
  }
  /* Inside the row: the rows touch each other and the edge of the card. */
  .found-row:focus-visible {
    outline-offset: -3px;
    border-radius: var(--_radius-card);
  }
  .found-row .title-text {
    align-content: start;
  }
  .found-row .article-title {
    font-size: 1.0625rem;
    line-height: 1.35;
  }
  .found-row .excerpt {
    color: var(--_ink);
  }
  .found-where {
    color: var(--_muted);
    font-size: 0.875rem;
    overflow-wrap: anywhere;
  }
  .found-row :is(.title-marks, .length) {
    color: var(--_ink);
  }
  .found-row .title-marks {
    align-content: start;
    font-weight: 600;
  }
  .kind-tile {
    display: none;
    place-items: center;
    width: 2.5rem;
    height: 2.5rem;
    border-radius: var(--_radius-control);
    background: var(--_status-tint);
    color: var(--_accent);
  }
  /* On the words of a title the ink stays readable over any highlight. */
  .article-title mark {
    border-radius: var(--_radius-sm);
    background: color-mix(in srgb, var(--_product-highlight, var(--_accent)) 35%, var(--_card));
    color: inherit;
  }
  /* On a phone its picture is beside its words, so that the articles are in sight too; with large text it has no room. */
  @container page (width < 34rem) {
    .found-courses .course-card-button {
      grid-template-columns: minmax(0, 28%) minmax(0, 1fr);
      grid-template-rows: none;
    }
    .found-courses .course-words {
      padding: var(--_space-3) var(--_space-4);
    }
    .found-courses .course-cards .article-title {
      font-size: 1.0625rem;
    }
  }
  @container page (width < 17em) {
    .found-courses .course-card-button {
      grid-template-columns: minmax(0, 1fr);
    }
    .found-courses .course-picture {
      display: none;
    }
  }
  /* The whole card is pressed: this says what for, where there is room. */
  .card-go {
    display: none;
  }
  .found-more {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 var(--_space-5);
  }
  .found-more .quiet {
    padding-inline: 0;
    color: var(--_ink);
  }
  /* What is slotted is of the page around, whose rules for a link win over these otherwise. */
  .found-more ::slotted(*) {
    display: inline-flex !important;
    align-items: center;
    min-height: var(--_tap);
    color: var(--_ink) !important;
    font-weight: 700;
    text-decoration: underline !important;
    text-underline-offset: 0.25em;
  }
  @container page (width >= 34rem) {
    .course-cards.wide .course-card-button:has(.card-go) {
      grid-template-columns: minmax(0, min(30%, 19.75rem)) minmax(0, 1fr) auto;
    }
    .card-go {
      display: flex;
      align-self: center;
      align-items: center;
      gap: var(--_space-2);
      min-height: var(--_tap);
      margin-inline-end: var(--_space-5);
      padding: 0 1.25rem;
      border-radius: var(--_radius-control);
      background: var(--_accent);
      color: var(--_accent-ink);
      font-weight: 700;
    }
    .course-card-button:hover .card-go {
      background: var(--_accent-hover);
    }
  }
  @container page (width >= 34em) {
    .found-row {
      grid-template-columns: auto minmax(0, 1fr) auto;
      padding: var(--_space-4) var(--_space-5);
    }
    .found-row .title-marks {
      flex-direction: column;
      align-items: flex-end;
    }
    .kind-tile {
      display: grid;
    }
    .found-row .kind > svg {
      display: none;
    }
  }
`;

/** The pieces of something that was found, with what was looked for told apart. */
export const renderPieces = (pieces: readonly ExcerptPiece[]): ReadonlyArray<TemplateResult | string> => pieces.map(({ text, found }) => (found ? html`<strong>${text}</strong>` : text));

/** The piece of an article that says what was looked for, or when its video does. Part `excerpt`. */
export function renderExcerpt(host: AcademyHost, { excerpt, moment, language }: FoundArticle): TemplateResult {
  if (!moment) return html`<span class="excerpt" part="excerpt" lang=${language}>${renderPieces(excerpt)}</span>`;
  return html`<span class="excerpt" part="excerpt">${withTitle(host, 'academy.saidAt', 'words', renderPieces(moment.excerpt), language, { moment: formatClock(moment.seconds) })}</span>`;
}

/** What opens an article that was found. */
export type OpenFound = (article: FoundArticle, row: Element) => void;

/** «Tema: Presupuestos. Es el paso 1 de «Presupuestos de principio a fin».» `mine`: the course the customer goes on with. Part `found-where`. */
function renderWhere(host: AcademyHost, { topic, step }: FoundArticle, mine: string | undefined): TemplateResult | typeof nothing {
  if (!topic && !step) return nothing;
  const inCourse = !step ? nothing : host.t(step.courseId === mine ? 'academy.isStepOfYours' : 'academy.isStepOf', { number: String(step.number), course: step.title });
  return html`<span class="found-where" part="found-where">${topic ? host.t('academy.inTopic', { topic }) : nothing} ${inCourse}</span>`;
}

/** «Video, desde 0:04» where the video says it, or how long the article takes. Part `article-length`. */
const renderFrom = (host: AcademyHost, article: FoundArticle): TemplateResult =>
  article.moment
    ? html`<span class="length kind" part="article-length">${film('')}${host.t('academy.kindAndTime', { kind: host.t('academy.video'), time: host.t('academy.fromMoment', { moment: formatClock(article.moment.seconds) }) })}</span>`
    : renderLength(host, article);

/** The articles that were found, each with where it is. Parts `results`, `article-button`, `excerpt`, `found-where` and `article-length`. */
export const renderFoundArticles = (host: AcademyHost, articles: readonly FoundArticle[], open: OpenFound, mine: string | undefined): TemplateResult =>
  html`<div class="card titles" part="results">
    <ul>
      ${articles.map(
        (article) =>
          html`<li>
            <button type="button" class="found-row" part="article-button" data-article=${article.id} @click=${(event: Event) => open(article, event.currentTarget as Element)}>
              <span class="kind-tile" aria-hidden="true">${(article.hasVideo ? film : page)('')}</span>
              <span class="title-text"><span class="article-title" lang=${article.language}>${article.title}</span> ${renderExcerpt(host, article)} ${renderWhere(host, article, mine)}</span>
              <span class="title-marks">${renderFrom(host, article)} ${renderLanguage(host, article.language)} ${renderMark(host, article)}</span>
            </button>
          </li>`,
      )}
    </ul>
  </div>`;

export interface FoundWays {
  readonly open: OpenFound;
  readonly seeCourse: (course: AcademyCourseSummary, origin: Element) => void;
  /** To the topics of the home, when there are any. */
  readonly seeTopics: (() => void) | undefined;
  /** The course the customer goes on with. */
  readonly mine: string | undefined;
  /** The slot with the ways out of the page around, when it has any. */
  readonly elsewhere: TemplateResult | typeof nothing;
}

/** The whole card opens it. Alone it has the room to say so. */
const renderFoundCourse = (host: AcademyHost, course: FoundCourse, see: FoundWays['seeCourse'], alone: boolean): TemplateResult =>
  renderCourseCard(host, course, 'course-button', see, {
    title: course.marked.title.map(({ text, found }) => (found ? html`<mark>${text}</mark>` : text)),
    description: renderPieces(course.marked.description),
    end: alone ? html`<span class="card-go">${host.t('academy.seeTheCourse')}${chevron('')}</span>` : nothing,
  });

const renderCourses = (host: AcademyHost, courses: readonly FoundCourse[], see: FoundWays['seeCourse']): TemplateResult =>
  html`<section class="home-part found-courses" part="found-courses" aria-labelledby="found-courses-title">
    <h3 id="found-courses-title">${host.t(courses.length === 1 ? 'academy.foundCourse' : 'academy.courses')}</h3>
    <ul class=${courses.length === 1 ? 'course-cards wide' : 'course-cards'}>
      ${courses.map((course) => renderFoundCourse(host, course, see, courses.length === 1))}
    </ul>
  </section>`;

/** What was found, in place of the page of a portal. Parts `found-courses`, `course-button`, `results`, `found-more` and `see-topics`. */
export const renderCoverFound = (host: AcademyHost, { courses = [], items }: Found, { open, seeCourse, seeTopics, mine, elsewhere }: FoundWays): TemplateResult =>
  html`${courses.length === 0 ? nothing : renderCourses(host, courses, seeCourse)}
  ${items.length === 0
    ? nothing
    : html`<section class="home-part" aria-labelledby="found-articles-title">
        <h3 id="found-articles-title">${host.t('academy.foundArticles')}</h3>
        ${renderFoundArticles(host, items, open, mine)}
      </section>`}
  ${seeTopics === undefined && elsewhere === nothing
    ? nothing
    : html`<p class="found-more" part="found-more">
        <span>${host.t('academy.notIt')}</span> ${seeTopics === undefined ? nothing : html`<button type="button" class="quiet" part="see-topics" @click=${seeTopics}>${host.t('academy.seeTopics')}</button>`}
        ${elsewhere}
      </p>`}`;
