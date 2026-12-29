import type { Academy, AcademyCourse, AcademyCourseSummary, AcademySectionSummary } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { formatDay } from '../format/dates.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { aboutExam } from './academy-exam.js';
import { countOf, isDue, isStarted, nextOf, renderLanguage, withTitle } from './academy-courses.js';
import type { AcademyHost } from './academy-courses.js';
import { award, check, chevron, more } from './icons.js';

export const homeStyles = css`
  .next-step {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-4);
    padding: var(--_space-4);
  }
  .next-text {
    display: grid;
    gap: var(--_space-1);
    overflow-wrap: anywhere;
  }
  .next-course {
    color: var(--_muted);
    font-size: 0.875rem;
    font-weight: 600;
  }
  .next-step h3 {
    font-size: 1.25rem;
  }
  .next-about {
    max-width: 70ch;
    color: var(--_muted);
  }
  /* Where the customer is in the course. It is only read: the course is where its articles are opened. */
  .stepper {
    display: grid;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .stage {
    --_mark: 1.75rem;
    position: relative;
    display: grid;
    grid-template-columns: var(--_mark) minmax(0, 1fr);
    align-items: start;
    column-gap: var(--_space-3);
    min-height: calc(var(--_mark) + var(--_space-3));
    color: var(--_muted);
    font-weight: 500;
  }
  .stage:last-child {
    min-height: 0;
  }
  .stage:not(:last-child)::after {
    content: '';
    position: absolute;
    inset-block: calc(var(--_mark) + 1px) 1px;
    inset-inline-start: calc(var(--_mark) / 2 - 1px);
    width: 2px;
    background: var(--_line);
  }
  .stage-mark {
    display: grid;
    place-items: center;
    width: var(--_mark);
    height: var(--_mark);
    border: 1.5px solid var(--_edge);
    border-radius: 50%;
    background: var(--_card);
    color: var(--_ink);
    font-size: 0.8125rem;
    font-weight: 700;
  }
  .stage-mark svg {
    width: 1rem;
    height: 1rem;
  }
  .stage-name {
    padding-block: 0.1875rem var(--_space-2);
    line-height: 1.4;
    overflow-wrap: anywhere;
  }
  .stage[aria-current] {
    color: var(--_ink);
    font-weight: 700;
  }
  .stage[aria-current] .stage-mark {
    border-color: var(--_ink);
    background: var(--_ink);
    color: var(--_card);
  }
  @container page (width >= 38rem) {
    .next-step {
      grid-template-columns: minmax(0, 1fr) auto;
      align-items: center;
      gap: 1.25rem;
      padding: var(--_space-5);
    }
    .stepper {
      grid-column: 1 / -1;
      grid-auto-flow: column;
      grid-auto-columns: minmax(0, 1fr);
    }
    .stage {
      grid-template-columns: minmax(0, 1fr);
      align-content: start;
      row-gap: var(--_space-2);
      min-height: 0;
    }
    .stage:not(:last-child)::after {
      inset-block: calc(var(--_mark) / 2 - 1px) auto;
      inset-inline: calc(var(--_mark) + 1px) 1px;
      width: auto;
      height: 2px;
    }
    .stage-name {
      padding: 0 var(--_space-3) 0 0;
      font-size: 0.8125rem;
    }
  }
  .home-part {
    display: grid;
    gap: var(--_space-3);
  }
  .home-part h3 {
    font-size: 1.125rem;
  }
  .rows {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .rows li + li {
    border-top: 1px solid var(--_line);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0 var(--_space-3);
    width: 100%;
    min-height: 3.25rem;
    padding: var(--_space-2) var(--_space-4);
    border: 0;
    border-radius: inherit;
    background: none;
    text-align: start;
    cursor: pointer;
  }
  .row:hover {
    background: var(--_hover);
  }
  .row:focus-visible {
    outline-offset: -3px;
  }
  .rows li:first-child {
    border-radius: var(--_radius-card) var(--_radius-card) 0 0;
  }
  .rows li:last-child {
    border-radius: 0 0 var(--_radius-card) var(--_radius-card);
  }
  .rows li:only-child {
    border-radius: var(--_radius-card);
  }
  .row .article-title {
    flex: 1 1 8rem;
    min-width: 0;
  }
  .row-about {
    display: flex;
    align-items: center;
    gap: var(--_space-1);
    color: var(--_muted);
    font-size: 0.875rem;
  }
  .row svg {
    flex: none;
    color: var(--_edge);
  }
  .row-about svg {
    width: 1.125rem;
    height: 1.125rem;
    color: inherit;
  }
  .topics .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-content: center;
  }
  .topics .row > svg {
    grid-area: 1 / 2 / span 2;
  }
  @container page (18rem <= width < 34rem) {
    .topics .row {
      display: flex;
      flex-wrap: nowrap;
    }
    .topics .row-about {
      flex: none;
    }
  }
  /* A card for each topic, with room to spare; on a phone they are the rows of a single one. */
  @container page (width >= 34rem) {
    .topics {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: var(--_space-4);
      background: none;
      box-shadow: none;
    }
    .topics li,
    .topics li:is(:first-child, :last-child, :only-child) {
      display: grid;
      border: 0;
      border-radius: var(--_radius-card);
      background: var(--_card);
      box-shadow: var(--_elevation-flat);
    }
    .topics .row {
      padding: var(--_space-4) 1.25rem;
    }
    .topics .row:focus-visible {
      outline-offset: 2px;
    }
  }
  .home-part > .quiet {
    justify-self: start;
    margin-inline-start: calc(-1 * var(--_space-2));
  }
`;

/** How many finished courses the home shows; «Cursos» has them all. */
const FINISHED_SHOWN = 5;
/** What fits in a line, the exam and the certificate at the end included. */
const MAX_STAGES = 6;

export type Stage =
  | { readonly kind: 'article'; readonly place: number; readonly title: string; readonly language: string; readonly state: 'done' | 'current' | 'left' }
  | { readonly kind: 'exam'; readonly place: number; readonly state: 'done' | 'current' | 'left' }
  | { readonly kind: 'certificate' }
  /** Several articles in one, before those that are named or after them. */
  | { readonly kind: 'several'; readonly state: 'done' | 'left'; readonly count: number };

/**
 * The course in as few steps as there is room for: the one the customer is in, which is the one they go on with unless `at` says another, the ones nearest to it, and what the course ends with. The
 * exam comes after the last article. Those that are completed say so; the rest are counted together at each end.
 */
export function stagesOf({ articles, exam, givesCertificate }: AcademyCourse, max = MAX_STAGES, at = placeOf(articles)): Stage[] {
  const named = articles.map(({ title, language, completion }, index): Stage => ({ kind: 'article', place: index + 1, title, language, state: index === at ? 'current' : completion === null ? 'left' : 'done' }));
  const end: Stage[] = [
    ...(exam === null ? [] : [{ kind: 'exam', place: articles.length + 1, state: exam.passedAt !== null ? 'done' : at === articles.length ? 'current' : 'left' } as const]),
    ...(givesCertificate ? [{ kind: 'certificate' } as const] : []),
  ];
  const [before, current, after] = [named.slice(0, at), named.slice(at, at + 1), named.slice(at + 1)];
  const room = max - end.length - current.length;
  const roomAfter = Math.min(after.length, room - Math.min(before.length, 1));
  const roomBefore = Math.min(before.length, room - roomAfter);
  const passed = before.slice(0, before.length - roomBefore + 1);
  const several = (stages: readonly Stage[]): Stage => ({ kind: 'several', state: stages.every((stage) => stage.kind === 'article' && stage.state === 'done') ? 'done' : 'left', count: stages.length });
  return [
    ...(before.length <= roomBefore ? before : [several(passed), ...before.slice(passed.length)]),
    ...current,
    ...(after.length <= roomAfter ? after : [...after.slice(0, roomAfter - 1), { kind: 'several', state: 'left', count: after.length - roomAfter + 1 } as const]),
    ...end,
  ];
}

/** Where the customer goes on in a course; past its last article when only its exam is left, or nothing is. */
function placeOf(articles: AcademyCourse['articles']): number {
  const next = nextOf(articles, -1);
  return next === undefined ? articles.length : articles.indexOf(next);
}

/** What a stage says: its mark, and its words. */
export function sayStage(host: AcademyHost, stage: Stage): { readonly mark: TemplateResult | number; readonly name: TemplateResult | string } {
  if (stage.kind === 'certificate') return { mark: award(''), name: host.t('academy.certificate') };
  if (stage.kind === 'several') {
    const count = String(stage.count);
    return stage.state === 'done' ? { mark: check(''), name: host.t('academy.manyCompleted', { count }) } : { mark: more(''), name: host.t('academy.stepsLeft', { count }) };
  }
  const name = stage.kind === 'exam' ? html`${host.t('academy.exam')}` : html`<span lang=${stage.language}>${stage.title}</span>`;
  if (stage.state === 'done') return { mark: check(''), name: html`${name} <span class="visually-hidden">${host.t('academy.completed')}</span>` };
  return { mark: stage.place, name };
}

export const isCurrent = (stage: Stage): boolean => (stage.kind === 'article' || stage.kind === 'exam') && stage.state === 'current';

function renderStage(host: AcademyHost, stage: Stage): TemplateResult {
  const { mark, name } = sayStage(host, stage);
  return html`<li class="stage" part="step" aria-current=${isCurrent(stage) ? 'step' : nothing}><span class="stage-mark">${mark}</span> <span class="stage-name">${name}</span></li>`;
}

/** Where the home leads to. */
export interface HomeWays {
  /** On with the course from its next step: an article, or its exam. */
  readonly goOn: (course: AcademyCourse, origin: Element) => void;
  readonly seeTopic: (topic: AcademySectionSummary) => void;
  readonly seeCourse: (course: AcademyCourseSummary, origin: Element) => void;
  readonly seeCourses: () => void;
}

/**
 * The next step of the customer, by its name (ADR-0170 §5): the article they go on with in the course they are in the middle of, or in the first one there is, and its exam once only that is
 * left. Parts `next-step`, `next-step-button`, `steps` and `step`.
 */
function renderNextStep(host: AcademyHost, course: AcademyCourse, goOn: HomeWays['goOn']): TemplateResult | typeof nothing {
  const { exam } = course;
  const next = nextOf(course.articles, -1);
  if (next === undefined && !isDue(exam)) return nothing;
  const started = isStarted(course);
  return html`<section class="card next-step" part="next-step" aria-labelledby="next-step-title">
    <div class="next-text">
      <p class="next-course">${withTitle(host, started ? 'academy.goOnWith' : 'academy.startWith', 'course', course.title, course.language)}</p>
      <h3 id="next-step-title" lang=${next?.language ?? nothing}>${next?.title ?? host.t('academy.courseExam')}</h3>
      <p class="next-about" lang=${next?.language ?? nothing}>${next === undefined && isDue(exam) ? aboutExam(host, exam) : next?.summary}</p>
      ${renderLanguage(host, next !== undefined && next.language !== host.readingLanguage ? next.language : course.language)}
    </div>
    <button type="button" class="action" part="next-step-button" aria-describedby="next-step-title" @click=${(event: Event) => goOn(course, event.currentTarget as Element)}>
      ${host.t(next === undefined ? 'academy.takeExam' : started ? 'academy.courseContinue' : 'academy.courseStart')}${chevron('')}
    </button>
    <ol class="stepper" part="steps" aria-label=${course.title}>
      ${stagesOf(course).map((stage) => renderStage(host, stage))}
    </ol>
  </section>`;
}

/** What there is by topic. Parts `topics` and `topic-button`. */
export const renderTopics = (host: AcademyHost, sections: Academy['sections'], seeTopic: HomeWays['seeTopic'], title: AcademyKey = 'academy.topics'): TemplateResult | typeof nothing =>
  sections.length === 0
    ? nothing
    : html`<section class="home-part" aria-labelledby="topics-title">
        <h3 id="topics-title">${host.t(title)}</h3>
        <ul class="card rows topics" part="topics">
          ${sections.map(
            (section) =>
              html`<li>
                <button type="button" class="row" part="topic-button" data-section=${section.id} @click=${() => seeTopic(section)}>
                  <span class="article-title">${section.label ?? host.t('academy.other')}</span> <span class="row-about">${countOf(host, section.articleCount)}</span>${chevron('')}
                </button>
              </li>`,
          )}
        </ul>
      </section>`;

/** What the customer finished, with the way to all of the courses when they are too many. Parts `finished-courses`, `course-button` and `all-courses`. */
export function renderFinished(host: AcademyHost, courses: Academy['courses'], { seeCourse, seeCourses }: Pick<HomeWays, 'seeCourse' | 'seeCourses'>): TemplateResult | typeof nothing {
  const finished = courses.flatMap((course) => (course.finishedAt === null ? [] : [{ course, on: formatDay(course.finishedAt, host.language) }]));
  if (finished.length === 0) return nothing;
  return html`<section class="home-part" part="finished-courses" aria-labelledby="finished-title">
    <h3 id="finished-title">${host.t('academy.finishedCourses')}</h3>
    <ul class="card rows">
      ${finished.slice(0, FINISHED_SHOWN).map(
        ({ course, on }) =>
          html`<li>
            <button type="button" class="row" part="course-button" data-course=${course.id} @click=${(event: Event) => seeCourse(course, event.currentTarget as Element)}>
              <span class="article-title" lang=${course.language}>${course.title}</span> ${renderLanguage(host, course.language)} <span class="row-about">${check('')}${host.t('academy.finishedOn', { date: on })}</span>
            </button>
          </li>`,
      )}
    </ul>
    ${finished.length > FINISHED_SHOWN ? html`<button type="button" class="quiet" part="all-courses" @click=${seeCourses}>${host.t('academy.allCourses', { count: String(courses.length) })}</button>` : nothing}
  </section>`;
}

/** What the academy says first (ADR-0170 §8): where to go on from, what there is by topic, and what the customer finished. */
export const renderHome = (host: AcademyHost, { courses, current, sections }: Academy, ways: HomeWays): TemplateResult =>
  html`${current === null ? nothing : renderNextStep(host, current, ways.goOn)} ${renderTopics(host, sections, ways.seeTopic)} ${renderFinished(host, courses, ways)}`;
