import type { AcademyArticle, AcademyCourse, AcademyCourseSummary, AcademyLearningPathSummary, OfferedExam } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { TasuPose } from '../brand/tasu-art.js';
import { formatDay } from '../format/dates.js';
import { listOf } from '../format/lists.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import type { Locale } from '../i18n/messages.js';
import { renderFlag } from './article-languages.js';
import type { CourseImages } from './course-images.js';
import { award, check, checklist, chevron, film, info, page } from './icons.js';

/** Something that is written: as it is, or in pieces, some of them marked. */
export type Words = string | ReadonlyArray<TemplateResult | string>;

/** The element these are drawn in: its texts, its language, whether Tasu shows, the images of its courses, and what is drawn now. */
export interface AcademyHost extends Pick<HTMLElement, 'shadowRoot'> {
  readonly language: Locale;
  /** What the customer reads in, which the marks compare with (ADR-0172 §2). */
  readonly readingLanguage: string;
  readonly tasuOn: boolean;
  tasuImage(pose: TasuPose): string;
  readonly courseImages: CourseImages;
  /** How far a course is, said in steps, its exam one of them (ADR-0186); without it, in articles. */
  readonly countsSteps: boolean;
  /** Each lesson is told as a reading or a video, and an exam with its questions (ADR-0186); without it, only how long an article takes. */
  readonly tellsKinds: boolean;
  t(key: AcademyKey, params?: Readonly<Record<string, string>>): string;
}

export const courseStyles = css`
  /* How far the customer is, said in words. Neutral: the accent is for what is pressed. */
  .progress,
  .article-mark,
  .completed,
  .updated {
    display: flex;
    align-items: center;
    gap: var(--_space-1);
    color: var(--_muted);
    font-size: 0.8125rem;
    font-weight: 600;
    overflow-wrap: anywhere;
  }
  .progress {
    flex-wrap: wrap;
    column-gap: var(--_space-2);
  }
  .gives {
    display: inline-flex;
    align-items: center;
    gap: var(--_space-1);
  }
  .article-button :is(.progress, .article-mark) {
    margin-top: var(--_space-1);
  }
  .progress svg,
  .article-mark svg,
  .completed svg,
  .updated svg {
    flex: none;
    width: 1.125rem;
    height: 1.125rem;
  }
  progress {
    appearance: none;
    flex: 0 1 10rem;
    block-size: 0.375rem;
    border: 0;
    border-radius: 999px;
    background: var(--_line);
    overflow: hidden;
  }
  progress::-webkit-progress-bar {
    background: var(--_line);
  }
  progress::-webkit-progress-value {
    background: var(--_muted);
  }
  progress::-moz-progress-bar {
    background: var(--_muted);
  }
  /* Who it is for (ADR-0178 §2): one of the two things somebody decides by, so it is as dark as the title. */
  .audience {
    max-width: 70ch;
    color: var(--_ink);
    overflow-wrap: anywhere;
  }
  /* In a list, of the size of what the course is about. */
  .article-button .audience {
    font-size: 0.8125rem;
  }
  /* The clock stays beside the words where they take two lines. */
  .size {
    flex-wrap: nowrap;
    align-items: flex-start;
  }
  .size svg {
    margin-top: calc((1lh - 1.125rem) / 2);
  }
  .length {
    color: var(--_muted);
    font-size: 0.8125rem;
    white-space: nowrap;
  }
  .kind {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
  }
  .kind svg {
    flex: none;
    width: 1.125rem;
    height: 1.125rem;
  }
  .course-section-head {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: space-between;
    gap: var(--_space-1) var(--_space-3);
    margin-bottom: var(--_space-3);
  }
  .course-section-title {
    min-width: 0;
    margin: 0;
    font-size: 1.125rem;
    overflow-wrap: anywhere;
  }
  /* On the line of the title by its words, not by its check. */
  .course-section-progress {
    align-items: baseline;
    margin-inline-start: auto;
  }
  .course-section-progress > svg {
    align-self: center;
  }
  .course-section + .course-section,
  .course-section + ol {
    margin-top: var(--_space-5);
  }
`;

/** «1 artículo», «5 artículos». */
export const countOf = (host: AcademyHost, count: number): string => (count === 1 ? host.t('academy.oneArticle') : host.t('academy.manyArticles', { count: String(count) }));

/** «1 curso», «3 cursos». */
export const coursesOf = (host: AcademyHost, count: number): string => (count === 1 ? host.t('academy.oneCourse') : host.t('academy.manyCourses', { count: String(count) }));

/** «12 min», «1 h 20 min»: how long something takes, in a row (ADR-0178 §3). */
export function shortTimeOf(host: AcademyHost, minutes: number): string {
  const [hours, rest] = [Math.floor(minutes / 60), minutes % 60];
  return [...(hours === 0 ? [] : [host.t('academy.hours', { count: String(hours) })]), ...(rest === 0 ? [] : [host.t('academy.minutes', { count: String(rest) })])].join(' ');
}

/** «unos 12 minutos», «cerca de 1 h 20 min»: the same where it is said by itself. */
export function timeOf(host: AcademyHost, minutes: number): string {
  if (minutes >= 60) return host.t('academy.aboutHours', { time: shortTimeOf(host, minutes) });
  return minutes === 1 ? host.t('academy.oneMinute') : host.t('academy.manyMinutes', { count: String(minutes) });
}

/** How long an article takes, in its row, and in a portal what it is: «Video, 12 min». `short`: the icon says it, and the word is for who does not see it. Part `article-length`. */
export function renderLength(host: AcademyHost, { minutes, hasVideo }: Pick<AcademyArticle, 'minutes' | 'hasVideo'>, short = false): TemplateResult {
  const time = shortTimeOf(host, minutes);
  if (!host.tellsKinds) return html`<span class="length" part="article-length" lang=${host.language}>${time}</span>`;
  const kind = host.t(hasVideo ? 'academy.video' : 'academy.reading');
  const said = short ? html`<span><span class="visually-hidden">${kind},</span> ${time}</span>` : host.t('academy.kindAndTime', { kind, time });
  return html`<span class="length kind" part="article-length" lang=${host.language}>${(hasVideo ? film : page)('')}${said}</span>`;
}

/** «10 preguntas». */
export const questionsOf = (host: AcademyHost, { questionCount }: OfferedExam): string => (questionCount === 1 ? host.t('academy.oneQuestion') : host.t('academy.manyQuestions', { count: String(questionCount) }));

/** The same of the exam of a course, whose title says what it is. Part `exam-length`. */
export const renderExamLength = (host: AcademyHost, exam: OfferedExam): TemplateResult => html`<span class="length kind" part="exam-length" lang=${host.language}>${checklist('')}${questionsOf(host, exam)}</span>`;

/** What a course is made of: «3 lecturas, 1 video y un examen». */
export function kindsOf(host: AcademyHost, { articles, exam }: Pick<AcademyCourse, 'articles' | 'exam'>): string {
  const videos = articles.filter(({ hasVideo }) => hasVideo).length;
  const readings = articles.length - videos;
  return listOf(
    [
      ...(readings === 0 ? [] : [readings === 1 ? host.t('academy.oneReading') : host.t('academy.manyReadings', { count: String(readings) })]),
      ...(videos === 0 ? [] : [videos === 1 ? host.t('academy.oneVideo') : host.t('academy.manyVideos', { count: String(videos) })]),
      ...(exam === null ? [] : [host.t('academy.anExam')]),
    ],
    host.language,
  );
}

/** Who a course is for, in the language of its title (ADR-0178 §2); nothing of one that does not say it. Part `course-audience`. */
export const renderAudience = ({ audience, language }: Pick<AcademyCourseSummary, 'audience' | 'language'>): TemplateResult | typeof nothing =>
  audience === null ? nothing : html`<span class="audience" part="course-audience" lang=${language}>${audience}</span>`;

/** Whether there is an exam the customer has not passed (ADR-0170 §6). */
export const isDue = (exam: OfferedExam | null): exam is OfferedExam => exam !== null && exam.passedAt === null;

/** Whether the customer did something of a course: its articles may come after its exam. */
export const isStarted = ({ completedCount, exam }: Pick<AcademyCourseSummary, 'completedCount' | 'exam'>): boolean => completedCount > 0 || (exam !== null && exam.passedAt !== null);

/** The steps of a course, its exam one of them, and how many are done: the certificate is none, since it is not taken but given. */
export const stepsOf = ({ articleCount, completedCount, exam }: Pick<AcademyCourseSummary, 'articleCount' | 'completedCount' | 'exam'>): { readonly done: number; readonly count: number } => ({
  done: completedCount + (exam !== null && exam.passedAt !== null ? 1 : 0),
  count: articleCount + (exam === null ? 0 : 1),
});

/** What a course has and how long it takes: «4 artículos · unos 12 minutos». */
export function sizeOfCourse(host: AcademyHost, { articleCount, minutes, exam }: Pick<AcademyCourseSummary, 'articleCount' | 'minutes' | 'exam'>): string {
  const articles = countOf(host, articleCount);
  return `${exam === null ? articles : host.t('academy.articlesAndExam', { articles })} · ${timeOf(host, minutes)}`;
}

/** The same of a path: «3 cursos · unos 40 minutos». */
export const sizeOfPath = (host: AcademyHost, { courseCount, minutes }: Pick<AcademyLearningPathSummary, 'courseCount' | 'minutes'>): string => `${coursesOf(host, courseCount)} · ${timeOf(host, minutes)}`;

/** How far the customer is in a course they did not finish, in words: what it has and takes, how many of its articles they completed, or that only its exam is left. */
export function aboutCourse(host: AcademyHost, { articleCount, minutes, completedCount, exam }: Pick<AcademyCourseSummary, 'articleCount' | 'minutes' | 'completedCount' | 'exam'>): string {
  if (!isStarted({ completedCount, exam })) return sizeOfCourse(host, { articleCount, minutes, exam });
  if (completedCount === articleCount && isDue(exam)) return host.t('academy.examLeft');
  if (!host.countsSteps) return host.t('academy.courseProgress', { done: String(completedCount), count: String(articleCount) });
  const { done, count } = stepsOf({ articleCount, completedCount, exam });
  return host.t('academy.stepsCount', { done: String(done), count: String(count) });
}

/** How far the customer is in something made of several: the day they finished it, or the words with the bar that repeats them. Until then it says that it gives a certificate, when it does (§7). */
function renderHowFar(
  host: AcademyHost,
  { done, count, finishedAt, finishedKey, started, words, givesCertificate }: { readonly done: number; readonly count: number; readonly finishedAt: string | null; readonly finishedKey: AcademyKey; readonly started: boolean; readonly words: string; readonly givesCertificate: boolean },
): TemplateResult {
  if (finishedAt !== null) return html`${check('')}${host.t(finishedKey, { date: formatDay(finishedAt, host.language) })}`;
  const gives = givesCertificate ? html` <span class="gives">${award('')}${host.t('academy.withCertificate')}</span>` : nothing;
  if (!started) return html`${words}${gives}`;
  return html`<progress part="progress" aria-hidden="true" value=${done} max=${count}></progress>${words}${gives}`;
}

/** How far the customer is in a course: what it has and takes, how many of its articles they completed, that only its exam is left, or the day they finished it. */
export function renderProgress(host: AcademyHost, course: Pick<AcademyCourseSummary, 'articleCount' | 'minutes' | 'completedCount' | 'finishedAt' | 'exam' | 'givesCertificate'>): TemplateResult {
  const { articleCount, completedCount, finishedAt, exam, givesCertificate } = course;
  const { done, count } = host.countsSteps ? stepsOf(course) : { done: completedCount, count: articleCount };
  return renderHowFar(host, { done, count, finishedAt, finishedKey: 'academy.courseFinished', started: isStarted({ completedCount, exam }), words: aboutCourse(host, course), givesCertificate });
}

/** How many courses a path has and how long they take, how many of them the customer finished, or the day they finished it (ADR-0177 §4). */
export function renderPathProgress(host: AcademyHost, path: Pick<AcademyLearningPathSummary, 'courseCount' | 'minutes' | 'completedCount' | 'finishedAt' | 'givesCertificate'>): TemplateResult {
  const { courseCount, completedCount, finishedAt, givesCertificate } = path;
  const words = completedCount > 0 ? host.t('academy.learningPathProgress', { done: String(completedCount), count: String(courseCount) }) : sizeOfPath(host, path);
  return renderHowFar(host, { done: completedCount, count: courseCount, finishedAt, finishedKey: 'academy.learningPathFinished', started: completedCount > 0, words, givesCertificate });
}

/** «En español» or «En inglés» of what comes in another language than the reading one (ADR-0172 §2). Part `article-language-mark`. */
export function renderLanguage(host: AcademyHost, language: string | undefined): TemplateResult | typeof nothing {
  if (language === undefined || language === host.readingLanguage) return nothing;
  return html`<span class="article-mark language-mark" part="article-language-mark" lang=${host.language}>${renderFlag(language)}${host.t(language === 'en' ? 'academy.inEnglish' : 'academy.inSpanish')}</span>`;
}

/** The academy's words around a title that may come in another language, which keeps its own `lang`. `slot` is the placeholder the title fills. */
export function withTitle(host: AcademyHost, key: AcademyKey, slot: string, title: Words, language: string | undefined, more: Readonly<Record<string, string>> = {}): TemplateResult {
  const [before, after = ''] = host.t(key, { ...more, [slot]: '\u0000' }).split('\u0000');
  return html`${before}<span lang=${language ?? nothing}>${title}</span>${after}`;
}

/** What a row of «Cursos» or of «Rutas» says. */
interface Listable {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly language: string;
}

/** One flat card with all of them: the title, the description and how far the customer is in each. */
function renderRows<T extends Listable>(
  host: AcademyHost,
  items: readonly T[],
  { part, button, label, audience, progress, open }: { readonly part: string; readonly button: string; readonly label: AcademyKey; readonly audience?: (item: T) => TemplateResult | typeof nothing; readonly progress: (item: T) => TemplateResult; readonly open: (item: T, row: Element) => void },
): TemplateResult | typeof nothing {
  if (items.length === 0) return nothing;
  return html`<section class="card articles untitled" part=${part} aria-label=${host.t(label)}>
    <ul>
      ${items.map(
        (item) =>
          html`<li>
            <button type="button" class="article-button" part=${button} data-course=${item.id} @click=${(event: Event) => open(item, event.currentTarget as Element)}>
              <span class="article-title" lang=${item.language}>${item.title}</span> <span class="article-summary" lang=${item.language}>${item.description}</span> ${audience?.(item) ?? nothing}
              <span class="progress">${progress(item)} ${renderLanguage(host, item.language)}</span>${chevron('')}
            </button>
          </li>`,
      )}
    </ul>
  </section>`;
}

/** «Cursos» (ADR-0170 §5): all of them, with who each is for and how far the customer is in it. The API says first the ones they are in the middle of. Parts `courses`, `course-button`, `course-audience` and `progress`. */
export const renderCourses = (host: AcademyHost, courses: readonly AcademyCourseSummary[], open: (course: AcademyCourseSummary, row: Element) => void): TemplateResult | typeof nothing =>
  renderRows(host, courses, { part: 'courses', button: 'course-button', label: 'academy.courses', audience: renderAudience, progress: (course) => renderProgress(host, course), open });

/** «Rutas» (ADR-0177 §4): the same for the paths of courses. Parts `learning-paths`, `learning-path-button` and `progress`. */
export const renderLearningPaths = (host: AcademyHost, paths: readonly AcademyLearningPathSummary[], open: (path: AcademyLearningPathSummary, row: Element) => void): TemplateResult | typeof nothing =>
  renderRows(host, paths, { part: 'learning-paths', button: 'learning-path-button', label: 'academy.learningPaths', progress: (path) => renderPathProgress(host, path), open });

/** «Completado», or that the article changed since; nothing of one the customer did not complete. */
export function renderMark(host: AcademyHost, { completion }: Pick<AcademyArticle, 'completion'>): TemplateResult | typeof nothing {
  if (completion === null) return nothing;
  return html`<span class="article-mark">${completion.updated ? html`${info('')}${host.t('academy.updated')}` : html`${check('')}${host.t('academy.completed')}`}</span>`;
}

/** Where to go on in a course from the article at `at`, or from before the first (−1): the next one that is not completed, and then the ones that were skipped. */
export const nextOf = (articles: readonly AcademyArticle[], at: number): AcademyArticle | undefined =>
  [...articles.slice(at + 1), ...articles.slice(0, Math.max(at, 0))].find(({ completion }) => completion === null);

/**
 * The steps of a course under the title of each of its sections, which names their list (ADR-0177 §2). `steps` are those of its articles in the order of the course, so their numbers count through it.
 * `open` is the article on screen, whose section is told apart, and beside which there is no room for how long each takes. `prefix` keeps the ids of two lists of a course apart. Parts `course-section`, `course-section-title`, `course-section-length` and `course-section-progress`.
 */
export function renderSections(host: AcademyHost, { articles, sections }: Pick<AcademyCourse, 'articles' | 'sections'>, steps: readonly TemplateResult[], list: (steps: readonly TemplateResult[], labelledBy: string) => TemplateResult, prefix: string, open?: string): TemplateResult[] {
  const byArticle = new Map(articles.map(({ id }, index) => [id, steps[index] as TemplateResult]));
  return sections.map(({ title, language, articleIds, minutes, completedCount }, index) => {
    const id = `${prefix}-section-${index}`;
    const params = { done: String(completedCount), count: String(articleIds.length) };
    return html`<div class="course-section" part="course-section" aria-current=${open !== undefined && articleIds.includes(open) ? 'true' : nothing}>
      <div class="course-section-head">
        <h3 id=${id} class="course-section-title" part="course-section-title" lang=${language}>${title}</h3>
        ${renderLanguage(host, language)}
        ${open === undefined ? html`<span class="length" part="course-section-length">${shortTimeOf(host, minutes)}</span>` : nothing}
        <span class="article-mark course-section-progress" part="course-section-progress">
          ${completedCount === articleIds.length ? check('') : nothing}<span aria-hidden="true">${host.t('academy.sectionProgress', params)}</span><span class="visually-hidden">${host.t('academy.sectionProgressAbout', params)}</span>
        </span>
      </div>
      ${list(articleIds.flatMap((article) => byArticle.get(article) ?? []), id)}
    </div>`;
  });
}

/** The courses or the paths of the home, read again, where they were: the one the customer comes back to did not move. */
export function inPlace<T extends { readonly id: string }>(items: readonly T[], before: readonly T[]): T[] {
  const placeOf = ({ id }: T): number => {
    const place = before.findIndex((item) => item.id === id);
    return place === -1 ? before.length : place;
  };
  return [...items].sort((a, b) => placeOf(a) - placeOf(b));
}
