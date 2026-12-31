import type { AcademyArticle, AcademyCourse, AcademyLearningPath, AcademyCourseSummary, OfferedExam } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { formatDay } from '../format/dates.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { WIDE } from './academy-menu.js';
import { isDue, isStarted, nextOf, renderAudience, renderLanguage, renderLength, renderMark, renderPathProgress, renderProgress, renderSections, sizeOfCourse, sizeOfPath } from './academy-courses.js';
import type { AcademyHost } from './academy-courses.js';
import { renderSmallSheet } from './certificate-sheet.js';
import { renderCoursePicture } from './course-picture.js';
import { award, check, chevron, clock } from './icons.js';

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
  /* The check of a finished course of a path stays beside its day, whose words are what breaks into lines. */
  .walk .row .progress:has(> svg) {
    flex-wrap: nowrap;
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

/** «10 preguntas, se aprueba con 8». */
export function shortExam(host: AcademyHost, exam: OfferedExam): string {
  const questions = exam.questionCount === 1 ? host.t('academy.oneQuestion') : host.t('academy.manyQuestions', { count: String(exam.questionCount) });
  return host.t('academy.examShort', { questions, needed: String(neededOf(exam)) });
}

/** One of the steps of an `ol.walk`, with the circle that joins it to the next. */
export const step = (mark: TemplateResult | number, content: TemplateResult, state?: 'current' | 'done'): TemplateResult =>
  html`<li class=${state === 'done' ? 'stage done' : 'stage'} aria-current=${state === 'current' ? 'step' : nothing}><span class="stage-mark" aria-hidden="true">${mark}</span> ${content}</li>`;

/** The button of an open step. */
const onwards = (part: string, text: string, article: string | undefined, go: (origin: Element) => void): TemplateResult =>
  html`<button type="button" class="action" part=${part} data-article=${article ?? nothing} @click=${(event: Event) => go(event.currentTarget as Element)}>${text}${chevron('')}</button>`;

/** What the certificate at the end of the steps is called, and when it comes. */
interface StepsEnd {
  readonly name: string;
  readonly when: string;
  /** All its classes: a low card, unless it says otherwise. */
  readonly className?: string;
}

/** The certificate at the end of the steps: what they get once finished, and then the way to it. */
const certificateStep = (host: AcademyHost, finishedAt: string | null, see: (origin: Element) => void, { name, when, className = 'card row' }: StepsEnd = { name: host.t('academy.yourCertificate'), when: host.t('academy.atTheEnd') }): TemplateResult =>
  step(
    award(''),
    finishedAt === null
      ? html`<div class=${className}><span class="step-title">${name}</span> <span class="row-about">${when}</span></div>`
      : html`<button type="button" class=${className} part="see-certificate" @click=${(event: Event) => see(event.currentTarget as Element)}>
          <span class="article-title">${name}</span> <span class="row-about">${host.t('academy.seeCertificate')}</span>
        </button>`,
    finishedAt === null ? undefined : 'done',
  );

/** The next step, open: what it is, and the one button that goes on with it. */
const openStep = (host: AcademyHost, title: string, about: string, language: string | undefined, button: TemplateResult, inSection = false, progress: TemplateResult | typeof nothing = nothing, className = 'card step-open'): TemplateResult =>
  html`<div class=${className}>
    <p class="next-course">${host.t('academy.upNext')}</p>
    ${inSection ? html`<h4 lang=${language ?? nothing}>${title}</h4>` : html`<h3 lang=${language ?? nothing}>${title}</h3>`}
    <p class="next-about" lang=${language ?? nothing}>${about}</p>
    ${progress} ${renderLanguage(host, language)} ${button}
  </div>`;

export function renderSteps(host: AcademyHost, course: AcademyCourse, ways: WalkWays): TemplateResult {
  const { exam, finishedAt } = course;
  const sectioned = course.sections.length > 0;
  const next = finishedAt === null ? nextOf(course.articles, -1) : undefined;
  const examNext = finishedAt === null && next === undefined && isDue(exam);
  const label = isStarted(course) ? 'academy.courseContinue' : 'academy.courseStart';
  const articles = course.articles.map((article, index) => {
    const mark = article.completion === null ? index + 1 : check('');
    if (article.id === next?.id) {
      return step(mark, openStep(host, article.title, article.summary, article.language, onwards('course-continue', host.t(label), article.id, (row) => ways.open(article, row)), sectioned, renderLength(host, article)), 'current');
    }
    return step(
      mark,
      html`<button type="button" class="card row" part="article-button" data-article=${article.id} lang=${article.language} @click=${(event: Event) => ways.open(article, event.currentTarget as Element)}>
        <span class="article-title">${article.title}</span> ${renderLanguage(host, article.language)} ${renderLength(host, article)} ${article.completion === null ? nothing : html`<span lang=${host.language}>${renderMark(host, article)}</span>`}
      </button>`,
      article.completion === null ? undefined : 'done',
    );
  });
  const examMark = exam?.passedAt === null ? course.articles.length + 1 : check('');
  const end = html`${exam === null
      ? nothing
      : examNext
        ? step(examMark, openStep(host, host.t('academy.exam'), shortExam(host, exam), undefined, onwards('course-continue', host.t('academy.takeExam'), undefined, ways.take)), 'current')
        : step(
            examMark,
            html`<button type="button" class="card row" part="course-exam" @click=${(event: Event) => ways.take(event.currentTarget as Element)}>
              <span class="article-title">${host.t('academy.exam')}</span> <span class="row-about">${shortExam(host, exam)}</span>
              ${exam.passedAt === null ? nothing : html`<span class="article-mark">${check('')}${host.t('academy.passed')}</span>`}
            </button>`,
            exam.passedAt === null ? undefined : 'done',
          )}
    ${course.givesCertificate ? certificateStep(host, finishedAt, ways.certificate) : nothing}`;
  if (!sectioned) return html`<ol class="walk">${articles} ${end}</ol>`;
  const sections = renderSections(host, course, articles, (steps, labelledBy) => html`<ol class="walk" aria-labelledby=${labelledBy}>${steps}</ol>`, 'walk');
  return html`${sections} ${exam === null && !course.givesCertificate ? nothing : html`<ol class="walk">${end}</ol>`}`;
}

/** Who the certificate of a course is of: the academy that gives it, and the name in the one they earned, when the academy knows it. */
export interface Receiver {
  readonly academyName: string;
  readonly name: string | undefined;
}

/** What says the certificate to come: its sentence for who listens, with the placeholder its title fills, and the name of the button that opens it. */
export interface ReceivesWords {
  readonly about: AcademyKey;
  readonly slot: 'course' | 'path';
  readonly see: AcademyKey;
}

const COURSE_WORDS: ReceivesWords = { about: 'academy.sheetAbout', slot: 'course', see: 'academy.seeCourseCertificate' };
const PATH_WORDS: ReceivesWords = { about: 'academy.learningPathSheetAbout', slot: 'path', see: 'academy.seePathCertificate' };

/** What may give a certificate: a course, or a path, which has no exam. */
type Certified = Pick<AcademyCourse, 'finishedAt' | 'title' | 'certificateLook'> & { readonly exam?: OfferedExam | null };

/** The certificate it gives, small, with the look of its product: theirs once finished, and until then with what it will say. */
export const renderSheetOf = (host: AcademyHost, { finishedAt, exam = null, title, certificateLook }: Certified, { academyName, name }: Receiver): TemplateResult | typeof nothing =>
  certificateLook === null
    ? nothing
    : renderSmallSheet(host, {
        ...certificateLook,
        academyName,
        name: finishedAt === null ? host.t('academy.yourName') : name,
        title,
        date: finishedAt === null ? host.t(exam === null ? 'academy.finishDate' : 'academy.passDate') : formatDay(finishedAt, host.language),
      });

/** «Lo que recibes al terminar»: the certificate it gives, with the look of its product, which once finished is theirs and opens. */
export function renderReceives(host: AcademyHost, certified: Certified, receiver: Receiver, see: (origin: Element) => void, words = COURSE_WORDS): TemplateResult | typeof nothing {
  const { finishedAt, title } = certified;
  const sheet = renderSheetOf(host, certified, receiver);
  if (sheet === nothing) return nothing;
  return html`<h3 id="receives-title">${host.t('academy.youGet')}</h3>
    ${finishedAt === null
      ? html`<p class="visually-hidden">${host.t(words.about, { [words.slot]: title })}</p>
          ${sheet}`
      : html`<button type="button" class="sheet-button" aria-label=${host.t(words.see)} @click=${(event: Event) => see(event.currentTarget as Element)}>${sheet}</button>`}`;
}

/** What `renderReceives` of a path needs. */
export const receivesOfPath = (host: AcademyHost, path: AcademyLearningPath, receiver: Receiver, see: (origin: Element) => void): TemplateResult | typeof nothing => renderReceives(host, path, receiver, see, PATH_WORDS);

/**
 * What tells of a course under its description: who it is for, and what it has and takes, which is also said once it is started. Under them goes how far the customer is. Parts `course-audience` and
 * `course-length`.
 */
export const renderAboutCourse = (host: AcademyHost, course: AcademyCourse): TemplateResult =>
  html`${renderAudience(course)}
    <p class="progress size" part="course-length">${clock('')}<span>${sizeOfCourse(host, { ...course, articleCount: course.articles.length })}</span></p>`;

/** The same of a path, which is for whoever its courses are. Part `learning-path-length`. */
export const renderAboutPath = (host: AcademyHost, path: AcademyLearningPath): TemplateResult => html`<p class="progress size" part="learning-path-length">${clock('')}<span>${sizeOfPath(host, path)}</span></p>`;

/** The page of a course or of a path: what it is, how far the customer is once finished, its steps and beside them what they get. `note` is who sees what they open: at the foot of that column, or under the title when there is none. */
function renderPage(
  { part, description, language, progress, label, steps, receives, note }: { readonly part: 'course' | 'learning-path'; readonly description: string; readonly language: string; readonly progress: TemplateResult | typeof nothing; readonly label: string; readonly steps: TemplateResult; readonly receives: TemplateResult | typeof nothing | undefined; readonly note: TemplateResult },
): TemplateResult {
  const content = part === 'course' ? 'course-articles' : 'learning-path-courses';
  return html`<p class="course-about" part="${part}-description" lang=${language}>${description}</p>
    ${progress}
    ${receives === undefined ? note : nothing}
    <div class="walk-layout ${receives === undefined ? '' : 'with-aside'}">
      <section part=${content} aria-label=${label}>${steps}</section>
      ${receives === undefined ? nothing : html`<aside class="course-receives" part="course-receives" aria-labelledby="receives-title">${receives} ${note}</aside>`}
    </div>`;
}

/**
 * A course as the customer walks it (ADR-0170 §5): its steps joined by a line, the next one open, its exam and its certificate at the end, and beside it what they get. `onward` is where its path
 * goes once it is finished (ADR-0177 §4). Parts `course-description`, those of `renderAboutCourse`, `course-progress`, `course-articles`, `article-button`, `course-continue`, `course-exam`, `see-certificate`, `course-receives`
 * and `certificate-sheet`.
 */
export function renderWalk(host: AcademyHost, course: AcademyCourse, receiver: Receiver, note: TemplateResult, ways: WalkWays, onward: TemplateResult | typeof nothing = nothing): TemplateResult {
  const { givesCertificate, finishedAt } = course;
  return renderPage({
    part: 'course',
    description: course.description,
    language: course.language,
    progress: html`${renderAboutCourse(host, course)} ${finishedAt === null ? nothing : html`<p class="progress" part="course-progress">${renderProgress(host, { ...course, articleCount: course.articles.length })}</p>`} ${onward}`,
    label: course.title,
    steps: renderSteps(host, course, ways),
    receives: givesCertificate ? renderReceives(host, course, receiver, ways.certificate) : undefined,
    note,
  });
}

export interface PathWays {
  readonly open: (course: AcademyCourseSummary, row: Element) => void;
  readonly certificate: (origin: Element) => void;
}

const endOf = (host: AcademyHost, { courses }: AcademyLearningPath): StepsEnd => ({
  name: host.t('academy.pathCertificate'),
  when: courses.length === 1 ? host.t('academy.atTheEnd') : host.t('academy.atTheEndOfCourses', { count: String(courses.length) }),
  className: 'card row path-end',
});

/**
 * The courses of a path, in order (ADR-0177 §4): a finished one with its check, the next one open, the others as links, any of which opens, and its certificate at the end. Parts
 * `learning-path-course` and `learning-path-continue`. In a portal (`isWhole`), where they are the whole page, each one has its picture and says what it is about, and the certificate is told apart.
 */
export function renderPathSteps(host: AcademyHost, path: AcademyLearningPath, ways: PathWays, isWhole = false): TemplateResult {
  const next = path.finishedAt === null ? path.courses.find(({ finishedAt }) => finishedAt === null) : undefined;
  return html`<ol class="walk">
    ${path.courses.map((course, index) => {
      const mark = course.finishedAt === null ? index + 1 : check('');
      const progress = html`<span class="progress">${renderProgress(host, course)}</span>`;
      const title = html`<span class="article-title" lang=${course.language}>${course.title}</span>`;
      if (course.id === next?.id) {
        const about = html`${renderAudience(course)} ${progress}`;
        const label = isStarted(course) ? 'academy.courseContinue' : 'academy.courseStart';
        const onward = onwards('learning-path-continue', host.t(label), undefined, (origin) => ways.open(course, origin));
        const open = (className?: string) => openStep(host, course.title, course.description, course.language, onward, false, about, className);
        return step(mark, isWhole ? html`<div class="card pictured">${renderCoursePicture(host, course)} ${open('step-open')}</div>` : open(), 'current');
      }
      return step(
        mark,
        html`<button type="button" class=${isWhole ? 'card row stop' : 'card row'} part="learning-path-course" data-course=${course.id} @click=${(event: Event) => ways.open(course, event.currentTarget as Element)}>
          ${isWhole
            ? html`${renderCoursePicture(host, course)}
                <span class="course-words">${title} <span class="article-summary" lang=${course.language}>${course.description}</span> ${renderLanguage(host, course.language)} ${progress}</span>`
            : html`${title} ${renderLanguage(host, course.language)} ${progress}`}
        </button>`,
        course.finishedAt === null ? undefined : 'done',
      );
    })}
    ${path.givesCertificate ? certificateStep(host, path.finishedAt, ways.certificate, isWhole ? endOf(host, path) : undefined) : nothing}
  </ol>`;
}

/** Whether there is something to say of how far the customer is in a path. */
export const isPathStarted = ({ completedCount, finishedAt }: Pick<AcademyLearningPath, 'completedCount' | 'finishedAt'>): boolean => completedCount > 0 || finishedAt !== null;

/** The page of a path, as that of a course. Parts `learning-path-description`, `learning-path-length`, `learning-path-progress`, `learning-path-courses`, `course-receives` and those of `renderPathSteps`. */
export function renderPathWalk(host: AcademyHost, path: AcademyLearningPath, receiver: Receiver, note: TemplateResult, ways: PathWays): TemplateResult {
  return renderPage({
    part: 'learning-path',
    description: path.description,
    language: path.language,
    progress: html`${renderAboutPath(host, path)} ${isPathStarted(path) ? html`<p class="progress" part="learning-path-progress">${renderPathProgress(host, { ...path, givesCertificate: false })}</p>` : nothing}`,
    label: path.title,
    steps: renderPathSteps(host, path, ways),
    receives: path.givesCertificate ? receivesOfPath(host, path, receiver, ways.certificate) : undefined,
    note,
  });
}
