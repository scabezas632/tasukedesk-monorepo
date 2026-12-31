import type { AcademyArticle, AcademyCourse, AcademyLearningPath } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { isDue, isStarted, kindsOf, nextOf, renderExamLength, renderLanguage, renderLength, renderMark, renderPathProgress, renderProgress, stepsOf } from './academy-courses.js';
import type { AcademyHost } from './academy-courses.js';
import { ROOMY } from './academy-menu.js';
import { isPathStarted, neededOf, renderAboutCourse, renderAboutPath } from './academy-walk.js';
import { renderCoursePicture } from './course-picture.js';
import { check, chevron } from './icons.js';

export const coursePageStyles = css`
  /* ADR-0186: what a page is, in the colour of the header, under the menu that has it too. */
  .band {
    --_highlight: var(--_product-highlight, var(--_header-ink));
    --_on-highlight: var(--_product-highlight-ink, var(--_header-bg));
    --_band-soft: color-mix(in srgb, var(--_header-ink) 26%, var(--_header-bg));
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.25rem;
    padding: var(--_space-4) var(--_page-side) clamp(1.5rem, 4cqi, 3rem);
    background: var(--_header-bg);
    color: var(--_header-ink);
    overflow-wrap: anywhere;
  }
  .band :focus-visible {
    outline-color: var(--_header-ink);
  }
  .cover-page .band :is(.crumb, .crumbs svg, .crumbs [aria-current], .course-about, .progress, .audience, .article-mark, .note) {
    color: inherit;
  }
  .band .crumb {
    min-width: var(--_tap);
    text-decoration: underline;
    text-underline-offset: 0.25em;
  }
  .band .action {
    min-height: 3.25rem;
    padding-inline: 1.75rem;
    background: var(--_highlight);
    color: var(--_on-highlight);
    font-size: 1.0625rem;
    overflow-wrap: anywhere;
  }
  .band .action:hover {
    background: color-mix(in srgb, var(--_highlight) 88%, var(--_on-highlight));
  }
  .band .action svg {
    flex: none;
  }
  .band progress,
  .band progress::-webkit-progress-bar {
    background: var(--_band-soft);
  }
  .band progress {
    block-size: 0.625rem;
    inline-size: 100%;
  }
  .band progress::-webkit-progress-value {
    background: var(--_highlight);
  }
  .band progress::-moz-progress-bar {
    background: var(--_highlight);
  }
  .band-about {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: center;
    gap: var(--_space-3);
  }
  .band-about h2 {
    font-size: 1.875rem;
    line-height: 1.08;
    letter-spacing: -0.035em;
    text-wrap: balance;
  }
  .band-about .course-about {
    max-width: 38rem;
    font-size: 1.1875rem;
    line-height: 1.45;
  }
  .band-size {
    display: flex;
    flex-wrap: wrap;
    gap: var(--_space-1) var(--_space-5);
  }
  .cover-page .band-size :is(.audience, .progress) {
    font-size: 1rem;
    font-weight: 600;
  }
  .band-onwards {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-3) 1.75rem;
    margin-block-start: var(--_space-2);
  }
  .band-progress {
    display: grid;
    flex: 0 1 16.25rem;
    gap: var(--_space-2);
    min-inline-size: 9rem;
  }
  .band-progress .progress {
    font-size: 0.9375rem;
  }
  .band-picture {
    display: none;
    overflow: hidden;
    border-radius: var(--_radius-card);
  }
  /* The steps of the course, a card for each of its sections. */
  .course-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    gap: 2rem;
  }
  .course-list {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-4);
  }
  :is(.course-list, .course-layout) h3 {
    font-size: 1.375rem;
    letter-spacing: -0.02em;
  }
  .list-card {
    overflow: hidden;
    border: 1px solid var(--_card-edge);
    border-radius: var(--_radius-card);
    background: var(--_card);
  }
  .list-card h4 {
    margin: 0;
    font: inherit;
  }
  .list-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: 0 var(--_space-4);
  }
  .list-head p {
    margin: 0;
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .course-list ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .list-section {
    display: grid;
    grid-template-columns: 1rem minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--_space-3);
    width: 100%;
    min-height: 3rem;
    padding: var(--_space-2) 1.25rem;
    border: 0;
    background: color-mix(in srgb, var(--_ink) 5%, var(--_card));
    color: var(--_ink);
    font-size: 1rem;
    font-weight: 700;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .list-section svg {
    width: 1rem;
    height: 1rem;
  }
  .list-section[aria-expanded='true'] > svg {
    transform: rotate(90deg);
  }
  .list-section > :last-child {
    font-size: 0.9375rem;
    font-weight: 600;
    white-space: nowrap;
  }
  .course-list li:not(:first-child),
  .course-list h4 + ol {
    border-block-start: 1px solid var(--_card-edge);
  }
  .list-step {
    --_mark: 2.25rem;
    display: grid;
    grid-template-columns: var(--_mark) minmax(0, 1fr);
    align-items: center;
    gap: var(--_space-1) var(--_space-4);
    width: 100%;
    min-height: 4.25rem;
    padding: 0.8125rem 1.25rem;
    border: 0;
    background: none;
    color: var(--_ink);
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  :is(.list-step, .list-section):hover {
    background: var(--_hover);
  }
  :is(.list-step, .list-section):focus-visible {
    outline-offset: -3px;
  }
  .list-step .stage-mark {
    border: 2px solid var(--_edge);
    background: none;
    color: inherit;
    font-size: 0.9375rem;
    font-weight: 800;
  }
  .list-words {
    display: grid;
    gap: 0.125rem;
  }
  .list-step .article-title {
    color: var(--_ink);
    font-size: 1.0625rem;
    font-weight: 700;
    line-height: 1.3;
  }
  .list-step .article-summary {
    font-size: 0.9375rem;
  }
  .list-side {
    display: flex;
    flex-wrap: wrap;
    grid-column: 2;
    gap: 0 var(--_space-3);
    font-size: 0.875rem;
    font-weight: 600;
  }
  .list-side :is(.length, .article-mark) {
    color: inherit;
    font-size: inherit;
  }
  .list-step.passed .stage-mark {
    border-color: transparent;
    background: var(--_done);
    color: var(--_card);
  }
  .list-step.passed:not(.renewed) .article-mark:not(.language-mark) {
    color: var(--_done);
  }
  .list-step.passed .article-mark:not(.language-mark) svg {
    display: none;
  }
  .course-list [aria-current] > .list-step {
    background: color-mix(in srgb, var(--_product-highlight, var(--_ink)) 18%, var(--_card));
  }
  .course-list [aria-current] .article-summary {
    color: var(--_ink);
  }
  .course-list [aria-current] .stage-mark {
    border-color: var(--_ink);
    background: var(--_product-highlight, var(--_ink));
    color: var(--_product-highlight-ink, var(--_card));
  }
  .cover-page .course-receives {
    max-width: none;
    padding: 1.375rem;
    border: 1px solid var(--_card-edge);
    border-radius: var(--_radius-card);
    background: var(--_card);
  }
  .cover-page .course-receives > :not(h3, .visually-hidden) {
    justify-self: start;
    width: min(100%, 23.75rem);
  }
  @container page (width >= 34em) {
    .list-step {
      grid-template-columns: var(--_mark) minmax(0, 1fr) auto;
    }
    .list-side {
      flex-flow: column nowrap;
      grid-column: 3;
      align-items: flex-end;
    }
  }
  @container ${ROOMY} {
    .band-about h2 {
      font-size: 3rem;
    }
    .band.pictured-band {
      grid-template-columns: minmax(0, 1fr) minmax(0, 30.25rem);
      align-items: center;
      gap: 2.5rem;
    }
    .band-picture {
      display: block;
    }
    .course-layout.with-aside {
      grid-template-columns: minmax(0, 1fr) minmax(0, 25.375rem);
    }
  }
`;

/** What goes on with a course, by the place of its next step; nothing of one with nothing left. */
export function sayOnwards(host: AcademyHost, course: AcademyCourse): string | undefined {
  const next = nextOf(course.articles, -1);
  if (next === undefined) return isDue(course.exam) ? host.t('academy.takeExam') : undefined;
  return isStarted(course) ? host.t('academy.continueWithStep', { step: String(course.articles.indexOf(next) + 1) }) : host.t('academy.beginCourse');
}

/** How far the customer is in a course they started, exam included. Part `cover-progress`. */
export function sayCourseSteps(host: AcademyHost, course: AcademyCourse): { readonly done: number; readonly count: number; readonly words: string } {
  const { done, count } = stepsOf({ ...course, articleCount: course.articles.length });
  return { done, count, words: host.t('academy.stepsCount', { done: String(done), count: String(count) }) };
}

const renderBar = (done: number, count: number): TemplateResult => html`<progress part="progress" aria-hidden="true" value=${done} max=${count}></progress>`;

/** What a course or a path has over it before it is read: where it is and its name. */
interface Named {
  readonly crumbs: TemplateResult;
  readonly title: TemplateResult;
}

/**
 * The top of the page of a course: what it is about, who it is for, what it takes, how far the customer is and the one button that goes on. `course` is missing until it is read. Parts `cover-head`,
 * `cover`, `course-description`, `course-audience`, `course-length`, `course-continue` and `cover-progress`.
 */
export function renderCourseBand(host: AcademyHost, { crumbs, title }: Named, course: AcademyCourse | undefined, goOn: (origin: Element) => void): TemplateResult {
  const onwards = course === undefined ? undefined : sayOnwards(host, course);
  const steps = course !== undefined && isStarted(course) ? sayCourseSteps(host, course) : undefined;
  return html`<section class="cover-head band ${course === undefined ? '' : 'pictured-band'}" part="cover-head cover">
    <div class="band-about">
      ${crumbs}
      <h2 tabindex="-1">${title}</h2>
      ${course === undefined
        ? nothing
        : html`<p class="course-about" part="course-description" lang=${course.language}>${course.description}</p>
            ${renderLanguage(host, course.language)}
            <div class="band-size">${renderAboutCourse(host, course)}</div>
            <div class="band-onwards">
              ${onwards === undefined ? nothing : html`<button type="button" class="action" part="course-continue" @click=${(event: Event) => goOn(event.currentTarget as Element)}>${onwards}${chevron('')}</button>`}
              ${steps === undefined ? nothing : html`<div class="band-progress">${renderBar(steps.done, steps.count)}<p class="progress" part="cover-progress">${steps.words}</p></div>`}
            </div>`}
    </div>
    ${course === undefined ? nothing : html`<div class="band-picture">${renderCoursePicture(host, course)}</div>`}
  </section>`;
}

/** The same of a path, whose next course has the button that goes on. Parts `cover-head`, `cover`, `learning-path-description`, `learning-path-length` and `cover-progress`. */
export function renderPathBand(host: AcademyHost, { crumbs, title }: Named, path: AcademyLearningPath | undefined): TemplateResult {
  return html`<section class="cover-head band" part="cover-head cover">
    <div class="band-about">
      ${crumbs}
      <h2 tabindex="-1">${title}</h2>
      ${path === undefined
        ? nothing
        : html`<p class="course-about" part="learning-path-description" lang=${path.language}>${path.description}</p>
            ${renderLanguage(host, path.language)}
            <div class="band-size">${renderAboutPath(host, path)}</div>
            ${isPathStarted(path)
              ? html`<div class="band-onwards">
                  <div class="band-progress">
                    ${path.finishedAt === null ? renderBar(path.completedCount, path.courses.length) : nothing}
                    <p class="progress" part="cover-progress">${path.finishedAt === null ? host.t('academy.learningPathProgress', { done: String(path.completedCount), count: String(path.courses.length) }) : renderPathProgress(host, { ...path, givesCertificate: false })}</p>
                  </div>
                </div>`
              : nothing}`}
    </div>
  </section>`;
}

/** The day a course was finished, over the page that says so. */
export const renderFinishedDay = (host: AcademyHost, course: AcademyCourse): TemplateResult =>
  html`<p class="progress" part="cover-progress">${renderProgress(host, { ...course, articleCount: course.articles.length, givesCertificate: false })}</p>`;

interface CourseListWays {
  readonly open: (article: AcademyArticle, origin: Element) => void;
  readonly take: (origin: Element) => void;
  readonly fold: (section: number, open: boolean) => void;
}

/**
 * Every step of a course on its page: what it is about, how long it takes, which ones are done and where the customer goes on. Any of them opens: the order guides and never blocks. `folds`: the
 * sections they closed, by their place. Parts `course-articles`, `course-kinds`, `content-section-button`, `article-button` and `course-exam`.
 */
export function renderCourseList(host: AcademyHost, course: AcademyCourse, folds: ReadonlyMap<number, boolean>, { open, take, fold }: CourseListWays): TemplateResult {
  const { articles, sections, exam, finishedAt } = course;
  const next = finishedAt === null ? nextOf(articles, -1) : undefined;
  const here = html`<span>${host.t(isStarted(course) ? 'academy.youAreHere' : 'academy.startHere')}</span>`;
  const row = (place: number, words: TemplateResult, side: TemplateResult, state: 'done' | 'renewed' | 'next' | undefined, part: string, article: AcademyArticle | undefined, go: (origin: Element) => void): TemplateResult =>
    html`<li aria-current=${state === 'next' ? 'step' : nothing}>
      <button type="button" class=${state === 'done' ? 'list-step passed' : state === 'renewed' ? 'list-step passed renewed' : 'list-step'} part=${part} data-article=${article?.id ?? nothing} lang=${article?.language ?? nothing} @click=${(event: Event) => go(event.currentTarget as Element)}>
        <span class="stage-mark" aria-hidden="true">${state === 'done' || state === 'renewed' ? check('') : place}</span>
        <span class="list-words">${words}</span>
        <span class="list-side" lang=${host.language}>${side} ${state === 'next' ? here : nothing}</span>
      </button>
    </li>`;
  const rows = articles.map((article, index) =>
    row(
      index + 1,
      html`<span class="article-title">${article.title}</span> <span class="article-summary">${article.summary}</span>`,
      html`${renderLength(host, article)} ${renderLanguage(host, article.language)} ${renderMark(host, article)}`,
      article.completion !== null ? (article.completion.updated ? 'renewed' : 'done') : article.id === next?.id ? 'next' : undefined,
      'article-button',
      article,
      (origin) => open(article, origin),
    ),
  );
  const last =
    exam === null
      ? []
      : [
          row(
            articles.length + 1,
            html`<span class="article-title">${host.t('academy.exam')}</span> <span class="article-summary">${host.t('academy.passWith', { needed: String(neededOf(exam)), count: String(exam.questionCount) })}</span>`,
            html`${renderExamLength(host, exam)} ${exam.passedAt === null ? nothing : html`<span class="article-mark">${check('')}${host.t('academy.passed')}</span>`}`,
            exam.passedAt !== null ? 'done' : finishedAt === null && next === undefined ? 'next' : undefined,
            'course-exam',
            undefined,
            take,
          ),
        ];
  const placeOf = new Map(articles.map(({ id }, index) => [id, index]));
  return html`<section class="course-list" part="course-articles" aria-labelledby="content-title">
    <div class="list-head">
      <h3 id="content-title">${host.t('academy.courseContent')}</h3>
      <p part="course-kinds">${kindsOf(host, course)}</p>
    </div>
    ${sections.length === 0
      ? html`<ol class="list-card">${rows}${last}</ol>`
      : html`${sections.map(({ title, language, articleIds, completedCount }, index) => {
            const isOpen = folds.get(index) ?? true;
            const [id, params] = [`list-section-${index}`, { done: String(completedCount), count: String(articleIds.length) }];
            return html`<div class="list-card">
              <h4>
                <button type="button" class="list-section" part="content-section-button" aria-expanded=${isOpen ? 'true' : 'false'} aria-controls=${isOpen ? id : nothing} @click=${() => fold(index, !isOpen)}>
                  ${chevron('')}<span lang=${language}>${title}</span>
                  <span><span aria-hidden="true">${host.t('academy.sectionProgress', params)}</span> <span class="visually-hidden">${host.t('academy.sectionProgressAbout', params)}</span></span>
                </button>
              </h4>
              ${isOpen ? html`<ol id=${id}>${articleIds.map((article) => rows[placeOf.get(article) ?? -1] ?? nothing)}</ol>` : nothing}
            </div>`;
          })}
          ${last.length === 0 ? nothing : html`<ol class="list-card">${last}</ol>`}`}
  </section>`;
}

/** What a page has under its band: the steps, and beside them what is received at the end. Parts `course-receives` and those of what is inside. */
export const renderCourseLayout = (steps: TemplateResult, receives: TemplateResult | typeof nothing): TemplateResult =>
  html`<div class=${receives === nothing ? 'course-layout' : 'course-layout with-aside'}>
    ${steps} ${receives === nothing ? nothing : html`<aside class="course-receives" part="course-receives" aria-labelledby="receives-title">${receives}</aside>`}
  </div>`;
