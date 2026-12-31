import type { AcademyArticle, AcademyCourse } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { renderExamLength, renderLanguage, renderLength, stepsOf } from './academy-courses.js';
import type { AcademyHost } from './academy-courses.js';
import { isCurrent, sayStage, stagesOf } from './academy-home.js';
import type { Stage } from './academy-home.js';
import { WIDE } from './academy-menu.js';
import { back as goBack, check, chevron } from './icons.js';

/** Up to how many steps a course shows whole: a longer one opens only the section of the step on screen. */
const SHOWN_WHOLE = 9;

export const lessonStyles = css`
  /* ADR-0186: the course over its lesson, in one line that stays while the page moves. */
  .course-strip {
    position: sticky;
    inset-block-start: 0;
    z-index: 2;
    flex: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--_space-1) var(--_space-5);
    padding: var(--_space-2) var(--_page-side);
    border-block-end: 1px solid var(--_card-edge);
    background: var(--_surface);
  }
  .strip-course {
    display: inline-flex;
    align-items: center;
    gap: var(--_space-2);
    max-width: 100%;
    min-height: var(--_tap);
    padding: 0;
    border: 0;
    background: none;
    font-size: 1.0625rem;
    font-weight: 800;
    line-height: 1.2;
    text-align: start;
    cursor: pointer;
  }
  .course-strip nav {
    min-width: 0;
  }
  /* One line, however long its name is: the strip is over what is read all the time. */
  .strip-course span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .strip-course:hover span {
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  .strip-course svg {
    flex: none;
  }
  .course-strip .step-count {
    display: flex;
    flex: none;
    align-items: center;
    gap: var(--_space-4);
    color: inherit;
    font-size: 1rem;
  }
  .course-strip progress {
    display: none;
    inline-size: 13.75rem;
    block-size: 0.625rem;
  }
  .course-strip progress,
  .course-strip progress::-webkit-progress-bar {
    background: var(--_bone);
  }
  .course-strip progress::-webkit-progress-value {
    background: var(--_ink);
  }
  .course-strip progress::-moz-progress-bar {
    background: var(--_ink);
  }
  .reading-page:has(> .course-strip) .reading :is(a, button, input, video, [tabindex]) {
    scroll-margin-block-start: 5rem;
  }
  @container ${WIDE} {
    .course-strip progress {
      display: block;
    }
  }
  /* Its colours are those of what it is in: the panel of the video, or a card beside the words. */
  .course-content {
    --_row: var(--_surface);
    --_row-ink: var(--_ink);
    --_row-soft: var(--_muted);
    --_here-row: color-mix(in srgb, var(--_product-highlight, var(--_ink)) 16%, var(--_surface));
    --_here-edge: var(--_ink);
    --_mark: 1.875rem;
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    min-width: 0;
    color: var(--_row-ink);
  }
  .video-side .course-content {
    --_row: var(--_lead);
    --_row-ink: var(--_on-lead);
    --_row-soft: color-mix(in srgb, var(--_on-lead) 78%, var(--_lead));
    --_here-row: color-mix(in srgb, var(--_on-lead) 15%, var(--_lead));
    --_here-edge: var(--_product-highlight, var(--_on-lead));
  }
  .course-content h3 {
    padding: var(--_space-1) var(--_space-3) var(--_space-2);
    font-size: 1.0625rem;
  }
  .course-content :is(ul, ol) {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .course-content :focus-visible {
    outline-color: currentColor;
    outline-offset: -3px;
  }
  .content-section {
    display: grid;
    grid-template-columns: 1.25rem minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--_space-2);
    width: 100%;
    min-height: var(--_tap);
    padding: 0 var(--_space-3);
    border: 0;
    border-radius: var(--_radius-control);
    background: none;
    color: var(--_row-soft);
    font-size: 0.875rem;
    font-weight: 800;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .content-section svg {
    width: 1rem;
    height: 1rem;
  }
  .content-section[aria-expanded='true'] > svg {
    transform: rotate(90deg);
  }
  .content-section > :last-child {
    font-weight: 600;
    white-space: nowrap;
  }
  .course-content .content-end {
    margin-block-start: var(--_space-2);
    padding-block-start: var(--_space-2);
    border-block-start: 1px solid color-mix(in srgb, var(--_row-ink) 26%, var(--_row));
  }
  .content-step {
    display: grid;
    grid-template-columns: var(--_mark) minmax(0, 1fr) auto;
    align-items: center;
    column-gap: var(--_space-3);
    box-sizing: border-box;
    width: 100%;
    min-height: 3.25rem;
    padding: var(--_space-1) var(--_space-3);
    border: 0;
    border-radius: var(--_radius-control);
    background: none;
    font-size: 0.9375rem;
    font-weight: 600;
    line-height: 1.3;
    text-align: start;
    overflow-wrap: anywhere;
  }
  button.content-step {
    cursor: pointer;
  }
  :is(button.content-step, .content-section):hover {
    background: color-mix(in srgb, var(--_row-ink) 9%, var(--_row));
  }
  .content-step .stage-mark {
    border: 2px solid color-mix(in srgb, var(--_row-ink) 60%, var(--_row));
    background: none;
    color: inherit;
    font-size: 0.875rem;
    font-weight: 800;
  }
  .content-step .stage-mark svg {
    width: 1rem;
    height: 1rem;
  }
  .content-step.passed .stage-mark {
    border-color: transparent;
    background: var(--_row-ink);
    color: var(--_row);
  }
  .video-side .content-step.passed .stage-mark {
    background: color-mix(in srgb, var(--_on-lead) 26%, var(--_lead));
    color: var(--_on-lead);
  }
  .content-step.certificate .stage-mark {
    border-color: transparent;
  }
  [aria-current] > .content-step {
    background: var(--_here-row);
    font-weight: 800;
  }
  [aria-current] > .content-step .stage-mark {
    border-color: var(--_here-edge);
    background: var(--_product-highlight, var(--_row-ink));
    color: var(--_product-highlight-ink, var(--_row));
  }
  .content-step :is(.length, .content-when) {
    color: var(--_row-soft);
    font-size: 0.875rem;
    font-weight: 500;
    white-space: nowrap;
  }
  .content-step .language-mark {
    color: inherit;
  }
  /* A long course moves inside its card, so that the index is never far under it. */
  .reading-aside > .course-content {
    max-block-size: max(20rem, 100dvh - 22rem);
    padding: var(--_space-3) var(--_space-2);
    border: 1px solid var(--_card-edge);
    border-radius: var(--_radius-card);
    overflow-y: auto;
  }
`;

/** The course over one of its articles (ADR-0186): its name, which is the way back to it, the step on screen and how far the customer is. `steps`: what opens its steps where they are not beside the lesson; `leave`: the focus went on to something else. Parts `course-strip`, `back`, `step-count` and `progress`. */
export function renderCourseStrip(host: AcademyHost, course: AcademyCourse, at: number, { see, leave, steps }: { readonly see: () => void; readonly leave: () => void; readonly steps: TemplateResult | typeof nothing }): TemplateResult {
  const { done, count } = stepsOf({ ...course, articleCount: course.articles.length });
  const left = ({ currentTarget, relatedTarget }: FocusEvent): void => {
    if (relatedTarget instanceof Node && !(currentTarget as Element).contains(relatedTarget)) leave();
  };
  return html`<div class="course-strip" part="course-strip" @focusout=${left}>
    <nav part="crumbs" aria-label=${host.t('academy.whereYouAre')}>
      <button type="button" class="strip-course" part="crumb back" lang=${course.language} @click=${see}>${goBack('')}<span>${course.title}</span></button>
    </nav>
    <p class="step-count" part="step-count">
      ${host.t('academy.stepOf', { step: String(at + 1), count: String(count) })}
      <progress part="progress" value=${done} max=${count} aria-label=${host.t('academy.stepsDone', { done: String(done), count: String(count) })}></progress>
    </p>
    ${steps}
  </div>`;
}

/** A course as one of its articles shows it. `at`: the step on screen. `folds`: the sections they opened or closed themselves, by their place. */
export interface CourseContent {
  readonly course: AcademyCourse;
  readonly at: number;
  readonly folds: ReadonlyMap<number, boolean>;
}

export interface ContentWays {
  readonly open: (article: AcademyArticle, origin: Element) => void;
  readonly take: (origin: Element) => void;
  readonly fold: (section: number, open: boolean) => void;
}

/** The step on screen is in sight when a list that moves on its own is drawn, and when the step changes. */
function showStep(element: Element | undefined): void {
  if (element === undefined) return;
  // It is not in the page yet while it is being drawn.
  queueMicrotask(() => {
    const list = element.closest('.course-content');
    const scroller = list?.closest<HTMLElement>('.video-panel, .steps-sheet') ?? (list as HTMLElement | null);
    if (scroller === null || scroller.clientHeight === 0) return;
    const [row, frame] = [element.getBoundingClientRect(), scroller.getBoundingClientRect()];
    if (row.top < frame.top || row.bottom > frame.bottom) scroller.scrollTop += row.top - frame.top - scroller.clientHeight / 3;
  });
}

/**
 * Every step of a course beside one of its articles (ADR-0186): which ones are done, the one on screen and how long each takes. Any of them opens: the order guides and never blocks. `titled`: it says
 * what it is, where no tab does. Parts `course-content`, `content-section-button`, `content-step` and `content-certificate`.
 */
export function renderCourseContent(host: AcademyHost, { course, at, folds }: CourseContent, { open, take, fold }: ContentWays, titled: boolean): TemplateResult {
  const { articles, sections } = course;
  const stages = stagesOf(course, Number.POSITIVE_INFINITY, at);
  const row = (stage: Stage, place: number): TemplateResult => {
    const { mark, name } = sayStage(host, stage);
    const icon = html`<span class="stage-mark" aria-hidden=${typeof mark === 'number' ? nothing : 'true'}>${mark}</span>`;
    if (stage.kind === 'certificate') return html`<li><p class="content-step certificate" part="content-certificate">${icon} <span>${name}</span> <span class="content-when">${host.t('academy.atTheEnd')}</span></p></li>`;
    const article = articles[place];
    const passed = 'state' in stage && stage.state === 'done';
    return html`<li aria-current=${isCurrent(stage) ? 'step' : nothing} ${ref(isCurrent(stage) ? showStep : undefined)}>
      <button type="button" class=${passed ? 'content-step passed' : 'content-step'} part="content-step" data-article=${article?.id ?? nothing} @click=${({ currentTarget }: Event) => (article === undefined ? take(currentTarget as Element) : open(article, currentTarget as Element))}>
        ${icon} <span>${name} ${article === undefined ? nothing : renderLanguage(host, article.language)}</span> ${article !== undefined ? renderLength(host, article, true) : course.exam === null ? nothing : renderExamLength(host, course.exam)}
      </button>
    </li>`;
  };
  const rows = stages.map(row);
  const steps = sections.length === 0 ? rows : rows.slice(articles.length);
  return html`<nav class="course-content" part="course-content" aria-label=${host.t('academy.courseContent')}>
    ${titled ? html`<h3>${host.t('academy.courseContent')}</h3>` : nothing}
    ${sections.length === 0
      ? nothing
      : html`<ul>
          ${sections.map(({ title, language, articleIds, completedCount }, index) => {
            const places = articles.flatMap(({ id }, place) => (articleIds.includes(id) ? [place] : []));
            const isOpen = folds.get(index) ?? (articles.length <= SHOWN_WHOLE || places.includes(at));
            const [id, params] = [`content-section-${index}`, { done: String(completedCount), count: String(articleIds.length) }];
            return html`<li>
              <button type="button" class="content-section" part="content-section-button" aria-expanded=${isOpen ? 'true' : 'false'} aria-controls=${isOpen ? id : nothing} @click=${() => fold(index, !isOpen)}>
                ${chevron('')}<span lang=${language}>${title}</span>
                <span>${completedCount === articleIds.length ? check('') : nothing}<span aria-hidden="true">${host.t('academy.sectionProgress', params)}</span> <span class="visually-hidden">${host.t('academy.sectionProgressAbout', params)}</span></span>
              </button>
              ${isOpen ? html`<ol id=${id}>${places.map((place) => rows[place])}</ol>` : nothing}
            </li>`;
          })}
        </ul>`}
    ${steps.length === 0 ? nothing : html`<ol class=${sections.length === 0 ? '' : 'content-end'}>${steps}</ol>`}
  </nav>`;
}
