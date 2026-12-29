import type { AcademyArticle, AcademyCourse, OfferedExam } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { formatDay } from '../format/dates.js';
import { WIDE } from './academy-menu.js';
import { isDue, isStarted, nextOf, renderMark, renderProgress, renderLanguage, renderSections } from './academy-courses.js';
import type { AcademyHost } from './academy-courses.js';
import { renderSmallSheet } from './certificate-sheet.js';
import { award, check, chevron } from './icons.js';

export const walkStyles = css`
  .view.walk-view {
    width: 100%;
    max-width: 70rem;
    margin-inline: auto;
  }
  @container ${WIDE} {
    .walk-view > .head h2 {
      font-size: 1.75rem;
      letter-spacing: -0.01em;
    }
  }
  .course-about {
    max-width: 70ch;
    color: var(--_muted);
    overflow-wrap: anywhere;
  }
  .walk-layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    gap: var(--_space-5) 2rem;
  }
  .walk {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  /* The steps of the home, taller: each one has a card, and the line goes on to the next. */
  .walk .stage {
    --_mark: 2.25rem;
    grid-template-columns: var(--_mark) minmax(0, 1fr);
    column-gap: var(--_space-3);
    min-height: 0;
    padding-bottom: var(--_space-3);
    color: var(--_ink);
    font-weight: inherit;
  }
  .walk .stage:last-child {
    padding-bottom: 0;
  }
  .walk .stage-mark {
    margin-top: var(--_space-2);
  }
  /* Downwards at every width: the home's steps lie flat where there is room. */
  .walk .stage:not(:last-child)::after {
    inset-block: calc(var(--_mark) + var(--_space-2) + 1px) calc(1px - var(--_space-2));
    inset-inline: calc(var(--_mark) / 2 - 1px) auto;
    width: 2px;
    height: auto;
  }
  .walk .row {
    justify-content: space-between;
    border-radius: var(--_radius-card);
    background: var(--_card);
  }
  .walk button.row:hover {
    background: var(--_hover);
  }
  .walk .row .article-title {
    flex: 1 1 10rem;
  }
  .walk .step-title {
    flex: 1 1 10rem;
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .walk .row-about {
    min-width: 0;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .walk div.row {
    cursor: default;
  }
  .step-open {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-1);
    padding: var(--_space-4) var(--_space-4) var(--_space-4);
    overflow-wrap: anywhere;
  }
  /* Under the title of a section the step is an h4, drawn as the h3 it is without one (ADR-0177 §2). */
  .step-open :is(h3, h4) {
    margin: 0;
    font-family: var(--_font-heading);
    font-size: 1.25rem;
    font-weight: 800;
    line-height: 1.25;
    text-wrap: balance;
  }
  .step-open .action {
    justify-self: start;
    min-width: min(7.5rem, 100%);
    margin-top: var(--_space-2);
  }
  .course-receives {
    display: grid;
    gap: var(--_space-4);
    max-width: 19.5rem;
  }
  .course-receives h3 {
    font-size: 0.9375rem;
  }
  .sheet-button {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    padding: 0;
    border: 0;
    border-radius: var(--_radius-sm);
    background: none;
    font: inherit;
    color: inherit;
    cursor: pointer;
  }
  @container ${WIDE} {
    .walk-layout.with-aside {
      grid-template-columns: minmax(0, 1fr) 19.5rem;
    }
  }
`;

export interface WalkWays {
  readonly open: (article: AcademyArticle, row: Element) => void;
  readonly take: (origin: Element) => void;
  readonly certificate: (origin: Element) => void;
}

/** How many right answers the mark takes, as the API counts them (ADR-0170 §6). */
const neededOf = ({ passMark, questionCount }: OfferedExam): number => Math.ceil((passMark * questionCount) / 100);

function shortExam(host: AcademyHost, exam: OfferedExam): string {
  const questions = exam.questionCount === 1 ? host.t('academy.oneQuestion') : host.t('academy.manyQuestions', { count: String(exam.questionCount) });
  return host.t('academy.examShort', { questions, needed: String(neededOf(exam)) });
}

/** One of the steps of an `ol.walk`, with the circle that joins it to the next. */
export const step = (mark: TemplateResult | number, content: TemplateResult, current = false): TemplateResult =>
  html`<li class="stage" aria-current=${current ? 'step' : nothing}><span class="stage-mark" aria-hidden="true">${mark}</span> ${content}</li>`;

/** The next step, open: what it is, and the one button that goes on with it. */
const openStep = (host: AcademyHost, title: string, about: string, language: string | undefined, button: TemplateResult, inSection = false): TemplateResult =>
  html`<div class="card step-open">
    <p class="next-course">${host.t('academy.upNext')}</p>
    ${inSection ? html`<h4 lang=${language ?? nothing}>${title}</h4>` : html`<h3 lang=${language ?? nothing}>${title}</h3>`}
    <p class="next-about" lang=${language ?? nothing}>${about}</p>
    ${renderLanguage(host, language)} ${button}
  </div>`;

export function renderSteps(host: AcademyHost, course: AcademyCourse, ways: WalkWays): TemplateResult {
  const { exam, finishedAt } = course;
  const sectioned = course.sections.length > 0;
  const next = finishedAt === null ? nextOf(course.articles, -1) : undefined;
  const examNext = finishedAt === null && next === undefined && isDue(exam);
  const label = isStarted(course) ? 'academy.courseContinue' : 'academy.courseStart';
  const onwards = (part: string, text: string, article: string | undefined, go: (origin: Element) => void): TemplateResult =>
    html`<button type="button" class="action" part=${part} data-article=${article ?? nothing} @click=${(event: Event) => go(event.currentTarget as Element)}>${text}${chevron('')}</button>`;
  const articles = course.articles.map((article, index) => {
    const mark = article.completion === null ? index + 1 : check('');
    if (article.id === next?.id) {
      return step(mark, openStep(host, article.title, article.summary, article.language, onwards('course-continue', host.t(label), article.id, (row) => ways.open(article, row)), sectioned), true);
    }
    return step(
      mark,
      html`<button type="button" class="card row" part="article-button" data-article=${article.id} lang=${article.language} @click=${(event: Event) => ways.open(article, event.currentTarget as Element)}>
        <span class="article-title">${article.title}</span> ${renderLanguage(host, article.language)} ${article.completion === null ? nothing : html`<span lang=${host.language}>${renderMark(host, article)}</span>`}
      </button>`,
    );
  });
  const examMark = exam?.passedAt === null ? course.articles.length + 1 : check('');
  const end = html`${exam === null
      ? nothing
      : examNext
        ? step(examMark, openStep(host, host.t('academy.exam'), shortExam(host, exam), undefined, onwards('course-continue', host.t('academy.takeExam'), undefined, ways.take)), true)
        : step(
            examMark,
            html`<button type="button" class="card row" part="course-exam" @click=${(event: Event) => ways.take(event.currentTarget as Element)}>
              <span class="article-title">${host.t('academy.exam')}</span> <span class="row-about">${shortExam(host, exam)}</span>
              ${exam.passedAt === null ? nothing : html`<span class="article-mark">${check('')}${host.t('academy.passed')}</span>`}
            </button>`,
          )}
    ${course.givesCertificate
      ? step(
          award(''),
          finishedAt === null
            ? html`<div class="card row"><span class="step-title">${host.t('academy.yourCertificate')}</span> <span class="row-about">${host.t('academy.atTheEnd')}</span></div>`
            : html`<button type="button" class="card row" part="see-certificate" @click=${(event: Event) => ways.certificate(event.currentTarget as Element)}>
                <span class="article-title">${host.t('academy.yourCertificate')}</span> <span class="row-about">${host.t('academy.seeCertificate')}</span>
              </button>`,
        )
      : nothing}`;
  if (!sectioned) return html`<ol class="walk">${articles} ${end}</ol>`;
  const sections = renderSections(host, course, articles, (steps, labelledBy) => html`<ol class="walk" aria-labelledby=${labelledBy}>${steps}</ol>`, 'walk');
  return html`${sections} ${exam === null && !course.givesCertificate ? nothing : html`<ol class="walk">${end}</ol>`}`;
}

/** Who the certificate of a course is of: the academy that gives it, and the name in the one they earned, when the academy knows it. */
export interface Receiver {
  readonly academyName: string;
  readonly name: string | undefined;
}

/** «Lo que recibes al terminar»: the certificate the course gives, with the look of its product, which once finished is theirs and opens. */
export function renderReceives(host: AcademyHost, course: AcademyCourse, { academyName, name }: Receiver, ways: WalkWays): TemplateResult | typeof nothing {
  const { finishedAt, exam, title, certificateLook } = course;
  if (certificateLook === null) return nothing;
  const sheet = renderSmallSheet(host, {
    ...certificateLook,
    academyName,
    name: finishedAt === null ? host.t('academy.yourName') : name,
    title,
    date: finishedAt === null ? host.t(exam === null ? 'academy.finishDate' : 'academy.passDate') : formatDay(finishedAt, host.language),
  });
  return html`<h3 id="receives-title">${host.t('academy.youGet')}</h3>
    ${finishedAt === null
      ? html`<p class="visually-hidden">${host.t('academy.sheetAbout', { course: title })}</p>
          ${sheet}`
      : html`<button type="button" class="sheet-button" aria-label=${host.t('academy.seeCourseCertificate')} @click=${(event: Event) => ways.certificate(event.currentTarget as Element)}>${sheet}</button>`}`;
}

/**
 * A course as the customer walks it (ADR-0170 §5): its steps joined by a line, the next one open, its exam and its certificate at the end, and beside it what they get. `note` is who sees what they
 * open: at the foot of that column, or under the title when there is none. Parts `course-description`, `course-progress`, `course-articles`, `article-button`, `course-continue`, `course-exam`,
 * `see-certificate`, `course-receives` and `certificate-sheet`.
 */
export function renderWalk(host: AcademyHost, course: AcademyCourse, receiver: Receiver, note: TemplateResult, ways: WalkWays): TemplateResult {
  const { givesCertificate, finishedAt } = course;
  return html`<p class="course-about" part="course-description" lang=${course.language}>${course.description}</p>
    ${finishedAt === null ? nothing : html`<p class="progress" part="course-progress">${renderProgress(host, { ...course, articleCount: course.articles.length })}</p>`}
    ${givesCertificate ? nothing : note}
    <div class="walk-layout ${givesCertificate ? 'with-aside' : ''}">
      <section part="course-articles" aria-label=${course.title}>${renderSteps(host, course, ways)}</section>
      ${givesCertificate ? html`<aside class="course-receives" part="course-receives" aria-labelledby="receives-title">${renderReceives(host, course, receiver, ways)} ${note}</aside>` : nothing}
    </div>`;
}
