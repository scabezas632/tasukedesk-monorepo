import type { Academy, AcademyCourseSummary, AcademyLearningPathSummary, OfferedCertificate, OfferedCertificateList } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { dayOf, mayBeShared, renderStateOf } from './academy-certificates.js';
import { aboutCourse, isStarted, nextOf, stepsOf, withTitle } from './academy-courses.js';
import type { AcademyHost } from './academy-courses.js';
import { renderFinished } from './academy-home.js';
import type { HomeWays } from './academy-home.js';
import { renderUnread } from './academy-read.js';
import type { Read } from './academy-read.js';
import { renderCoursePicture } from './course-picture.js';
import { award, check, chevron } from './icons.js';
import { renderState } from './state-view.js';
import { formatDay } from '../format/dates.js';
import { listOf } from '../format/lists.js';
import type { AcademyKey } from '../i18n/academy-messages.js';

/** ADR-0186: «Mi avance», a page of a portal. */
export const progressPageStyles = css`
  .in-progress,
  .in-progress-courses,
  .certificate-rows {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .in-progress {
    gap: var(--_space-4);
  }
  .in-progress .course-picture {
    width: 100%;
    height: 100%;
    max-height: 11.75rem;
    object-fit: cover;
  }
  .in-progress > .card {
    overflow: hidden;
  }
  .in-progress-course {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .in-progress-body {
    display: grid;
    align-content: center;
    gap: var(--_space-2);
    padding: var(--_space-5);
  }
  /* The height of its title has room of its own over the words. */
  .in-progress > .in-progress-body {
    gap: var(--_space-1);
    padding-block: var(--_space-3) var(--_space-4);
  }
  .in-progress > .in-progress-body > .in-progress-courses {
    margin-block-start: var(--_space-2);
  }
  .in-progress-title {
    min-height: var(--_tap);
    padding: 0;
    border: 0;
    background: none;
    color: var(--_ink);
    font-family: var(--_font-heading);
    font-size: 1.3125rem;
    font-weight: 800;
    line-height: 1.2;
    letter-spacing: -0.015em;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .in-progress-title:hover {
    text-decoration: underline;
    text-decoration-thickness: 2px;
    text-underline-offset: 0.18em;
  }
  .in-progress progress {
    width: 100%;
    block-size: 0.625rem;
  }
  .in-progress progress,
  .in-progress progress::-webkit-progress-bar {
    background: var(--_bone);
  }
  .in-progress progress::-webkit-progress-value {
    background: var(--_ink);
  }
  .in-progress progress::-moz-progress-bar {
    background: var(--_ink);
  }
  .in-progress-words {
    color: var(--_ink);
    overflow-wrap: anywhere;
  }
  .in-progress .action {
    justify-content: center;
    margin: 0 var(--_space-5) var(--_space-5);
  }
  .progress-pair {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: start;
    gap: 2.25rem 2rem;
  }
  .in-progress-courses {
    gap: var(--_space-1);
  }
  .path-course {
    display: grid;
    grid-template-columns: 2rem minmax(0, 1fr);
    align-items: center;
    gap: 0 var(--_space-3);
    width: 100%;
    min-height: 3.5rem;
    padding: var(--_space-1) 0;
    border: 0;
    border-radius: var(--_radius-control);
    background: none;
    color: var(--_ink);
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .path-course:hover .path-course-name {
    text-decoration: underline;
    text-underline-offset: 0.18em;
  }
  .path-course-name,
  .certificate-name {
    display: block;
    color: var(--_ink);
    font-weight: 700;
    line-height: 1.35;
  }
  .path-course-state,
  .certificate-about {
    display: block;
    color: var(--_muted);
    font-size: 0.9375rem;
  }
  .path-course-mark,
  .certificate-mark {
    display: grid;
    place-items: center;
    box-sizing: border-box;
    border: 1px solid var(--_edge);
    border-radius: 50%;
    color: var(--_ink);
  }
  .path-course-mark {
    width: 2rem;
    height: 2rem;
    font-size: 0.875rem;
    font-weight: 700;
  }
  .current .path-course-mark,
  .certificate-row:not(.pending) .certificate-mark {
    border-color: var(--_ink);
    background: var(--_product-highlight, var(--_ink));
    color: var(--_product-highlight-ink, var(--_card));
  }
  .done .path-course-mark {
    border-color: var(--_done);
    background: var(--_done);
    color: var(--_card);
  }
  .certificate-row {
    display: grid;
    grid-template-columns: 2.75rem minmax(0, 1fr);
    align-items: center;
    gap: var(--_space-2) var(--_space-4);
    padding: var(--_space-4) var(--_space-5);
    overflow-wrap: anywhere;
  }
  .certificate-row + .certificate-row {
    border-block-start: 1px solid var(--_card-edge);
  }
  .certificate-mark {
    width: 2.75rem;
    height: 2.75rem;
  }
  .certificate-mark svg {
    width: 1.375rem;
    height: 1.375rem;
  }
  .pending .certificate-mark {
    border: 2px dashed var(--_edge);
    color: var(--_muted);
  }
  .certificate-row .certificate-state {
    margin: 0;
  }
  .certificate-row > .secondary {
    grid-column: 2;
    justify-self: start;
  }
  .cover-head .about {
    font-size: 1rem;
  }
  .nothing-begun {
    display: grid;
    justify-items: center;
    gap: var(--_space-4);
  }
  @container page (width >= 34rem) {
    .in-progress-course {
      grid-template-columns: minmax(0, 14rem) minmax(0, 1fr) auto;
      align-items: center;
    }
    .in-progress-course .action {
      margin: 0 var(--_space-5) 0 0;
    }
    .certificate-row {
      grid-template-columns: 2.75rem minmax(0, 1fr) auto;
    }
    .certificate-row > .secondary {
      grid-column: 3;
    }
  }
  @container page (width >= 60em) {
    .in-progress-course {
      grid-template-columns: minmax(0, 17.5rem) minmax(0, 1fr) auto;
    }
    .progress-pair:has(> :nth-child(2)) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
  }
`;

export interface ProgressWays extends Pick<HomeWays, 'seeCourse' | 'seeCourses'> {
  /** From its next step. */
  readonly goOn: (course: AcademyCourseSummary, origin: Element) => void;
  readonly seePath: (path: AcademyLearningPathSummary, origin: Element) => void;
  readonly seeCertificate: (id: string, title: string, origin: Element) => void;
  readonly askCertificates: () => void;
}

/** What a customer has begun and what they finished, and each path with its courses. */
interface Begun {
  readonly courses: readonly AcademyCourseSummary[];
  readonly finished: readonly AcademyCourseSummary[];
  readonly paths: ReadonlyArray<{ readonly path: AcademyLearningPathSummary; readonly courses: readonly AcademyCourseSummary[] }>;
}

function begunOf({ courses, learningPaths }: Academy): Begun {
  const byId = new Map(courses.map((course) => [course.id, course]));
  return {
    courses: courses.filter((course) => course.finishedAt === null && isStarted(course)),
    finished: courses.filter(({ finishedAt }) => finishedAt !== null),
    paths: learningPaths
      .map((path) => ({ path, courses: path.courseIds.flatMap((id) => byId.get(id) ?? []) }))
      .filter(({ path, courses: inPath }) => path.finishedAt !== null || inPath.some((course) => course.finishedAt !== null || isStarted(course))),
  };
}

/** «1 curso en marcha, 1 curso completado y 1 ruta a medio camino»; nothing of whoever began nothing. */
export function sayProgress(host: AcademyHost, home: Academy): string | undefined {
  const { courses, finished, paths } = begunOf(home);
  const pathsDone = paths.filter(({ path }) => path.finishedAt !== null).length;
  const said = (count: number, one: AcademyKey, many: AcademyKey): readonly string[] => (count === 0 ? [] : [host.t(count === 1 ? one : many, { count: String(count) })]);
  const parts = [
    ...said(courses.length, 'academy.oneCourseBegun', 'academy.manyCoursesBegun'),
    ...said(finished.length, 'academy.oneCourseDone', 'academy.manyCoursesDone'),
    ...said(paths.length - pathsDone, 'academy.onePathBegun', 'academy.manyPathsBegun'),
    ...said(pathsDone, 'academy.onePathDone', 'academy.manyPathsDone'),
  ];
  return parts.length === 0 ? undefined : listOf(parts, host.language);
}

const renderBar = (done: number, count: number): TemplateResult => html`<progress part="progress" aria-hidden="true" value=${done} max=${count}></progress>`;

/** `current`: the one the academy brings whole, so what comes next in it is known. */
function renderCourse(host: AcademyHost, course: AcademyCourseSummary, current: Academy['current'], { goOn, seeCourse }: ProgressWays): TemplateResult {
  const { done, count } = stepsOf(course);
  const next = current?.id === course.id ? nextOf(current.articles, -1) : undefined;
  const [name, onwards] = [`in-progress-${course.id}`, `go-on-${course.id}`];
  return html`<li class="card in-progress-course" part="course-in-progress">
    ${renderCoursePicture(host, course)}
    <div class="in-progress-body">
      <button type="button" class="in-progress-title" id=${name} part="course-button" data-course=${course.id} lang=${course.language} @click=${(event: Event) => seeCourse(course, event.currentTarget as Element)}>${course.title}</button>
      ${renderBar(done, count)}
      <p class="in-progress-words"><strong>${aboutCourse(host, course)}</strong>${next === undefined ? nothing : html`. ${withTitle(host, 'academy.nextStepIs', 'title', next.title, next.language)}`}</p>
    </div>
    <button type="button" class="action" id=${onwards} part="course-continue" aria-labelledby="${onwards} ${name}" @click=${(event: Event) => goOn(course, event.currentTarget as Element)}>${host.t('academy.courseContinue')}${chevron('')}</button>
  </li>`;
}

/** Its number or its check, its name and how far it is. */
function renderPathCourse(host: AcademyHost, course: AcademyCourseSummary, place: number, { seeCourse }: ProgressWays): TemplateResult {
  const isDone = course.finishedAt !== null;
  return html`<li class=${isDone ? 'done' : isStarted(course) ? 'current' : ''}>
    <button type="button" class="path-course" part="path-course-button" @click=${(event: Event) => seeCourse(course, event.currentTarget as Element)}>
      <span class="path-course-mark">${isDone ? check('') : place}</span>
      <span><span class="path-course-name" lang=${course.language}>${course.title}</span> <span class="path-course-state">${isDone ? host.t('academy.completed') : aboutCourse(host, course)}</span></span>
    </button>
  </li>`;
}

function renderPath(host: AcademyHost, { path, courses }: Begun['paths'][number], ways: ProgressWays): TemplateResult {
  const { completedCount, courseCount, finishedAt, givesCertificate } = path;
  const howFar = host.t('academy.learningPathProgress', { done: String(completedCount), count: String(courseCount) });
  return html`<li class="card in-progress-body" part="path-in-progress">
    <button type="button" class="in-progress-title" part="learning-path-button" lang=${path.language} @click=${(event: Event) => ways.seePath(path, event.currentTarget as Element)}>${path.title}</button>
    <p class="in-progress-words">
      ${finishedAt === null ? html`<strong>${howFar}</strong>${givesCertificate ? `. ${host.t('academy.pathWillGive')}` : nothing}` : host.t('academy.learningPathFinished', { date: formatDay(finishedAt, host.language) })}
    </p>
    <ol class="in-progress-courses">
      ${courses.map((course, index) => renderPathCourse(host, course, index + 1, ways))}
    </ol>
  </li>`;
}

/** One they have: whose it is, its day and, when there is that to say, whether it is public or was annulled. */
function renderEarned(host: AcademyHost, item: OfferedCertificate, severalAcademies: boolean, { seeCertificate }: ProgressWays): TemplateResult {
  const { id, title, name, earnedOn, annulledAt, academyName } = item;
  const [heading, see] = [`certificate-title-${id}`, `certificate-see-${id}`];
  const whose = [...(name === null ? [] : [name]), ...(annulledAt === null ? [dayOf(host, earnedOn)] : [])].join(', ');
  const about = [...(whose === '' ? [] : [whose]), ...(severalAcademies ? [academyName] : [])].join(' · ');
  return html`<li class="certificate-row" part="certificate-item">
    <span class="certificate-mark">${award('')}</span>
    <div><span class="certificate-name" id=${heading}>${title}</span> ${about === '' ? nothing : html`<span class="certificate-about">${about}</span>`} ${renderStateOf(host, item)}</div>
    <button type="button" class="secondary" id=${see} part="certificate-button" aria-labelledby="${see} ${heading}" @click=${(event: Event) => seeCertificate(id, title, event.currentTarget as Element)}>${host.t('academy.seeCertificate')}</button>
  </li>`;
}

/** One that a course in progress gives when it ends. */
function renderPending(host: AcademyHost, course: AcademyCourseSummary): TemplateResult {
  const { done, count } = stepsOf(course);
  const left = count - done;
  return html`<li class="certificate-row pending" part="certificate-item">
    <span class="certificate-mark">${award('')}</span>
    <div><span class="certificate-name" lang=${course.language}>${course.title}</span> <span class="certificate-about">${host.t(left === 1 ? 'academy.oneStepLeft' : 'academy.manyStepsLeft', { count: String(left) })}</span></div>
  </li>`;
}

/** Those they have come from the API, and only when there is one; the others are known without it. */
function renderCertificates(host: AcademyHost, { certificateCount }: Academy, certificates: Read<OfferedCertificateList>, pending: readonly AcademyCourseSummary[], ways: ProgressWays): TemplateResult | typeof nothing {
  if (certificateCount === 0 && pending.length === 0) return nothing;
  const items = certificates.kind === 'ready' ? certificates.value.items : [];
  const severalAcademies = new Set(items.map(({ academyName }) => academyName)).size > 1;
  return html`<section class="home-part" aria-labelledby="my-certificates-title">
    <h3 id="my-certificates-title">${host.t('academy.myCertificates')}</h3>
    ${mayBeShared(items) ? html`<p class="certificate-about">${host.t('academy.certificatesAbout')}</p>` : nothing}
    ${certificates.kind === 'ready' || certificateCount === 0 ? nothing : renderUnread(host, certificates, ways.askCertificates)}
    ${items.length + pending.length === 0
      ? nothing
      : html`<ul class="card certificate-rows" part="certificates">
          ${items.map((item) => renderEarned(host, item, severalAcademies, ways))} ${pending.map((course) => renderPending(host, course))}
        </ul>`}
  </section>`;
}

/**
 * «Mi avance»: the courses in progress, the paths they began with each of their courses, the certificates, with those that a course in progress will give, and what they finished. Parts
 * `course-in-progress`, `course-button`, `course-continue`, `progress`, `path-in-progress`, `learning-path-button`, `path-course-button`, `certificates`, `certificate-item`, `certificate-state`,
 * `certificate-button`, `finished-courses` and `all-courses`.
 */
export function renderProgressPage(host: AcademyHost, home: Academy, certificates: Read<OfferedCertificateList>, ways: ProgressWays): TemplateResult {
  const { courses, finished, paths } = begunOf(home);
  if (courses.length + finished.length + paths.length + home.certificateCount === 0) {
    return html`<div class="nothing-begun">
      ${renderState<AcademyKey>(host, { kind: 'empty', titleKey: 'academy.nothingBegunTitle', textKey: 'academy.nothingBegunText' })}
      <button type="button" class="action" part="all-courses" @click=${ways.seeCourses}>${host.t('academy.toCourses')}</button>
    </div>`;
  }
  const pending = courses.filter(({ givesCertificate }) => givesCertificate);
  return html`${courses.length === 0
      ? nothing
      : html`<section class="home-part" aria-labelledby="in-progress-title">
          <h3 id="in-progress-title">${host.t('academy.coursesStarted')}</h3>
          <ul class="in-progress">
            ${courses.map((course) => renderCourse(host, course, home.current, ways))}
          </ul>
        </section>`}
    <div class="progress-pair">
      ${paths.length === 0
        ? nothing
        : html`<section class="home-part" aria-labelledby="my-paths-title">
            <h3 id="my-paths-title">${host.t('academy.myPaths')}</h3>
            <ul class="in-progress">
              ${paths.map((path) => renderPath(host, path, ways))}
            </ul>
          </section>`}
      ${renderCertificates(host, home, certificates, pending, ways)}
    </div>
    ${renderFinished(host, home.courses, ways)}`;
}
