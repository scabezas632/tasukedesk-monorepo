import { TasukeApiError } from '@tasuke/sdk';
import type { AskedQuestion, CustomerExam, OfferedExam } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { ReactiveController, ReactiveControllerHost, TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { answerExam, readExam } from '../api/academy-api.js';
import type { WidgetApi } from '../api/widget-api.js';
import { formatDay, formatDayTime } from '../format/dates.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import type { AcademyHost } from './academy-paths.js';
import { isGone, LatestRead, LOADING, reasonOf } from './academy-read.js';
import type { Read } from './academy-read.js';
import { check, chevron } from './icons.js';
import { renderState } from './state-view.js';

export const examStyles = css`
  .exam,
  .exam-form > .card {
    display: grid;
    gap: var(--_space-2);
  }
  .exam h3 {
    font-size: 0.875rem;
  }
  .exam-result h3 {
    font-size: 1rem;
  }
  .exam-about,
  .exam-news,
  .exam-form,
  .exam-result {
    overflow-wrap: anywhere;
  }
  .exam-about {
    color: var(--_muted);
    font-size: 0.8125rem;
  }
  .exam-news {
    font-weight: 600;
  }
  .exam-form,
  .exam-form ol {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .exam-form .card {
    padding: var(--_space-4);
  }
  .exam-question fieldset {
    display: grid;
    gap: var(--_space-1);
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  .exam-question legend {
    padding: 0 0 var(--_space-1);
    font-weight: 700;
  }
  .exam-question legend .hint {
    display: block;
  }
  /* The whole line answers, not the control alone, which stays beside the first line of a long one. */
  .exam-option {
    display: flex;
    align-items: flex-start;
    gap: var(--_space-2);
    min-height: var(--_tap);
    margin-inline: calc(-1 * var(--_space-2));
    padding: calc((var(--_tap) - 1.5em) / 2) var(--_space-2);
    border-radius: var(--_radius-sm);
    cursor: pointer;
  }
  .exam-option:hover {
    background: var(--_hover);
  }
  .exam-option input {
    flex: none;
    width: 1.25rem;
    height: 1.25rem;
    margin: 0.125em 0 0;
    accent-color: var(--_accent);
  }
  .exam-result h4 {
    margin: 0;
    font-family: var(--_font-heading);
    font-size: 0.8125rem;
    font-weight: 700;
  }
  .exam-result ul {
    display: grid;
    gap: var(--_space-3);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .exam-result .quiet {
    margin-inline-start: calc(-1 * var(--_space-2));
    text-align: start;
  }
  .exam-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--_space-2);
  }
`;

/** The exam of what is open: its title, and its language once known. */
export interface ExamToTake {
  /** That of its article or its path. */
  readonly id: string;
  readonly title: string;
  readonly language?: string | undefined;
}

/** The exam open, in place of its article or its path. */
export interface OpenExam extends ExamToTake {
  readonly content: Read<CustomerExam>;
  /** The questions are on screen; otherwise, how the last attempt went. */
  readonly asking: boolean;
  /** They tried to send it with questions unanswered: each one says so until it has its answer. */
  readonly checked: boolean;
  readonly sending: boolean;
  /** Why the answers could not be sent, when trying again may do. */
  readonly problem: AcademyKey | undefined;
  /** What became of what they sent, when it was not corrected. */
  readonly news: AcademyKey | undefined;
}

/** An exam as it opens, and as it is left after each thing the customer does in it. */
const QUIET = { checked: false, sending: false, problem: undefined, news: undefined } as const;

/** Answers that were not corrected, and never will be: what to say once it is known where the customer stands. */
const NEWS: Readonly<Partial<Record<string, AcademyKey>>> = { EXAM_ALREADY_ANSWERED: 'academy.examAnswered', EXAM_CHANGED: 'academy.examChanged', EXAM_ATTEMPTS_EXHAUSTED: 'academy.examNotSent' };

/** What a customer chose in the questions of an attempt. */
interface Draft extends Pick<CustomerExam, 'attempt' | 'questions'> {
  readonly chosen: ReadonlyMap<string, readonly string[]>;
}

const asksTheSame = (a: AskedQuestion, b: AskedQuestion): boolean =>
  a.kind === b.kind && a.text === b.text && a.options.length === b.options.length && a.options.every(({ id, text }) => b.options.some((option) => option.id === id && option.text === text));

/** The answers of `draft` that still hold: those to the same attempt, in what is asked as it was. */
function chosenFor({ attempt, questions }: CustomerExam, draft: Draft | undefined): Draft['chosen'] {
  if (draft?.attempt !== attempt) return new Map();
  return new Map([...draft.chosen].filter(([questionId]) => {
    const [before, now] = [draft.questions, questions].map((asked) => asked.find((question) => question.id === questionId));
    return before !== undefined && now !== undefined && asksTheSame(before, now);
  }));
}

interface ExamHost extends ReactiveControllerHost, HTMLElement {
  readonly api: WidgetApi | undefined;
}

/**
 * The exam a customer takes (ADR-0170 §6). The API corrects it, and says what is asked, how many attempts are left and how each one went. What they choose lives here alone until they send it, also
 * while they go back to the article or open another exam. `passed` is told of every exam that arrives passed, also when it was before.
 */
export class ExamTaker implements ReactiveController {
  open: OpenExam | undefined;

  private readonly host: ExamHost;
  private readonly passed: (exam: CustomerExam) => void;
  private readonly read = new LatestRead();
  /** By the id of each exam: the answer to one may arrive once another is open. */
  private readonly drafts = new Map<string, Draft>();
  /** What takes the focus once it is drawn. */
  private target: string | undefined;

  constructor(host: ExamHost, passed: (exam: CustomerExam) => void) {
    this.host = host;
    this.passed = passed;
    host.addController(this);
  }

  hostUpdated(): void {
    const { target } = this;
    this.target = undefined;
    if (target !== undefined) this.host.shadowRoot?.querySelector<HTMLElement>(target)?.focus();
  }

  take({ id, title, language }: ExamToTake): void {
    this.show({ ...QUIET, id, title, language, content: LOADING, asking: false });
    void this.load();
  }

  /** Reads the open exam again, after a failure. */
  retry(): void {
    if (this.open !== undefined) this.take(this.open);
  }

  /** The customer went back to its article or its path. What they chose stays. */
  close(): void {
    this.read.drop();
    this.show(undefined);
  }

  /** It is another customer, or another academy. */
  forget(): void {
    this.drafts.clear();
    this.close();
  }

  /** «Intentar de nuevo». */
  tryAgain(): void {
    if (this.open === undefined) return;
    this.target = '.exam-form input';
    this.show({ ...this.open, ...QUIET, asking: true });
  }

  /** That of the open exam. */
  private get draft(): Draft | undefined {
    return this.open === undefined ? undefined : this.drafts.get(this.open.id);
  }

  chosenIn(questionId: string): readonly string[] {
    return this.draft?.chosen.get(questionId) ?? [];
  }

  choose({ id, kind }: AskedQuestion, value: string, chosen: boolean): void {
    const { open, draft } = this;
    if (draft !== undefined && open?.sending === false) {
      const others = kind === 'SEVERAL' ? this.chosenIn(id).filter((other) => other !== value) : [];
      this.drafts.set(open.id, { ...draft, chosen: new Map([...draft.chosen, [id, chosen ? [...others, value] : others]]) });
    }
    this.host.requestUpdate();
  }

  /** The questions of the open exam without an answer. */
  get unanswered(): readonly AskedQuestion[] {
    return this.draft?.questions.filter(({ id }) => this.chosenIn(id).length === 0) ?? [];
  }

  async send(): Promise<void> {
    const [{ api }, { open }] = [this.host, this];
    if (api === undefined || open?.content.kind !== 'ready' || open.sending) return;
    if (this.unanswered.length > 0) {
      this.target = '.exam-form [aria-invalid="true"]';
      return this.show({ ...open, ...QUIET, checked: true });
    }
    this.show({ ...open, ...QUIET, sending: true });
    const { id, number, attempt, questions } = open.content.value;
    try {
      const exam = await answerExam(api, id, { number, attempt, answers: questions.map((question) => ({ questionId: question.id, chosen: [...this.chosenIn(question.id)] })) });
      if (api !== this.host.api) return;
      if (this.open?.id === id) this.read.drop(); // what was asked before this one is older
      this.arrived(exam, false);
    } catch (error) {
      if (api !== this.host.api || this.open?.id !== id) return;
      const news = error instanceof TasukeApiError ? NEWS[error.code] : undefined;
      if (news !== undefined) return this.load(news);
      const reason = reasonOf(error);
      if (isGone(reason)) this.failed(this.open, { kind: 'error', reason });
      else this.show({ ...this.open, sending: false, problem: reason });
    }
  }

  private async load(news?: AcademyKey): Promise<void> {
    const [{ api }, { open }] = [this.host, this];
    if (api === undefined || open === undefined) return;
    const content = await this.read.of(readExam(api, open.id));
    if (content === undefined) return; // they left
    if (content.kind !== 'ready') return this.failed(open, content);
    const { value: exam } = content;
    this.arrived(exam, exam.last === null || chosenFor(exam, this.draft).size > 0 || news === 'academy.examChanged', news);
  }

  /** There is no exam to show, for now or for good. */
  private failed(open: OpenExam, content: Read<CustomerExam>): void {
    if (open.sending) this.moveTo('h2');
    this.show({ ...open, content, sending: false });
  }

  /** The exam as the customer has it now. By then they may be looking at another, or at none. `asking`: they go on with the questions, when there are some. */
  private arrived(exam: CustomerExam, asking: boolean, news?: AcademyKey): void {
    const { open } = this;
    this.drafts.set(exam.id, { attempt: exam.attempt, questions: exam.questions, chosen: chosenFor(exam, this.drafts.get(exam.id)) });
    if (exam.passedAt !== null) this.passed(exam);
    if (open?.id !== exam.id) return;
    const asks = asking && exam.questions.length > 0;
    if (open.sending) this.moveTo(asks ? 'h2' : '#exam-result');
    this.show({ ...open, ...QUIET, content: { kind: 'ready', value: exam }, asking: asks, news });
  }

  /** What they pressed goes with what they sent: the focus goes to what comes in its place, unless they went on with the page. */
  private moveTo(target: string): void {
    if (this.host.shadowRoot?.activeElement != null || document.activeElement === document.body) this.target = target;
  }

  private show(open: OpenExam | undefined): void {
    this.open = open;
    this.host.requestUpdate();
  }
}

/** What an exam takes, said before it is opened. */
const aboutExam = (host: AcademyHost, { questionCount, passMark }: OfferedExam): string =>
  host.t('academy.examAbout', { questions: questionCount === 1 ? host.t('academy.oneQuestion') : host.t('academy.manyQuestions', { count: String(questionCount) }), mark: String(passMark) });

/** The exam of the article they read, where «Marcar como leído» is in the others. Parts `exam` and `take-exam`. */
export function renderExamOffer(host: AcademyHost, exam: OfferedExam, weight: 'action' | 'secondary', take: (origin: Element) => void): TemplateResult {
  return html`<section class="exam" part="exam" aria-labelledby="exam-title">
    <h3 id="exam-title">${host.t('academy.exam')}</h3>
    <p id="exam-takes">${aboutExam(host, exam)}</p>
    <button type="button" class=${weight} part="take-exam" aria-describedby="exam-takes" @click=${(event: Event) => take(event.currentTarget as Element)}>${host.t('academy.takeExam')}</button>
  </section>`;
}

/** The exam of a path as its last step. Part `path-exam`. */
export function renderExamStep(host: AcademyHost, exam: OfferedExam, place: number, take: (origin: Element) => void): TemplateResult {
  const passed = exam.passedAt !== null;
  return html`<li>
    <button type="button" class="article-button" part="path-exam" @click=${(event: Event) => take(event.currentTarget as Element)}>
      <span class="step" aria-hidden="true">${passed ? check('') : place}</span> <span class="article-title">${host.t('academy.exam')}</span> <span class="article-summary">${aboutExam(host, exam)}</span>
      ${passed ? html`<span class="article-mark">${check('')}${host.t('academy.passed')}</span>` : nothing}${chevron('')}
    </button>
  </li>`;
}

/** What the customer can do from an exam that only the academy knows how to. */
export interface ExamWays {
  readonly back: () => void;
  /** To the article where a question of the exam of a path is reviewed. */
  readonly review: (article: { readonly id: string; readonly title: string }) => void;
  /** Where they go on from it once they passed it. */
  readonly onwards: () => TemplateResult | typeof nothing;
}

/**
 * The exam, in place of its article or its path: its questions, or how the last attempt went. Parts: `back`, `header`, `exam-about`, `exam-news`, `question`, `option`, `send-answers`,
 * `exam-note`, `exam-error`, `exam-result`, `exam-score`, `missed`, `review`, `exam-wait`, `try-again`.
 */
export function renderExam(host: AcademyHost, taker: ExamTaker, open: OpenExam, ways: ExamWays): TemplateResult {
  return html`<div class="view article-view">
    <button type="button" class="quiet back" part="back" @click=${ways.back}>${host.t('academy.backTo', { place: open.title })}</button>
    <header class="head" part="header">
      <h2 tabindex="-1">${host.t('academy.examOf')} <span lang=${open.language ?? nothing}>${open.title}</span></h2>
      ${renderAbout(host, open.content)}
    </header>
    <p class="exam-news" part="exam-news" role="status">${open.news === undefined ? nothing : host.t(open.news)}</p>
    ${renderContent(host, taker, open, ways)}
  </div>`;
}

function renderAbout(host: AcademyHost, content: Read<CustomerExam>): TemplateResult | typeof nothing {
  if (content.kind !== 'ready' || content.value.passedAt !== null) return nothing;
  const { needed, questionCount, attemptsLeft, attemptsPerDay } = content.value;
  return html`<p class="exam-about" part="exam-about">
    ${host.t('academy.examNeeds', { needed: String(needed), count: String(questionCount) })} ${host.t('academy.examAttempts', { left: String(attemptsLeft), count: String(attemptsPerDay) })}
  </p>`;
}

function renderContent(host: AcademyHost, taker: ExamTaker, open: OpenExam, ways: ExamWays): TemplateResult {
  const { content } = open;
  if (content.kind === 'loading') return renderState<AcademyKey>(host, { kind: 'loading', shape: 'list' });
  if (content.kind === 'error') return renderState<AcademyKey>(host, { kind: 'error', textKey: content.reason, ...(isGone(content.reason) ? { pose: 'searching' } : { retry: () => taker.retry() }) });
  return open.asking ? renderQuestions(host, taker, open, content.value) : renderResult(host, taker, open, content.value, ways);
}

function renderQuestions(host: AcademyHost, taker: ExamTaker, open: OpenExam, { questions }: CustomerExam): TemplateResult {
  const left = open.checked ? taker.unanswered : [];
  const submit = (event: Event): void => {
    event.preventDefault();
    void taker.send();
  };
  const problem = left.length > 0 ? host.t('academy.unansweredCount', { count: String(left.length) }) : open.problem === undefined ? undefined : host.t(open.problem);
  return html`<form class="exam-form" novalidate @submit=${submit}>
    <ol lang=${open.language ?? nothing}>
      ${questions.map((question, index) => renderQuestion(host, taker, question, { place: index + 1, count: questions.length, missing: left.includes(question) }))}
    </ol>
    <div class="card completion">
      ${problem === undefined ? nothing : html`<p class="field-error" part="exam-error" role="alert">${problem}</p>`}
      <button type="submit" class="action" part="send-answers" aria-describedby="exam-note" aria-disabled=${open.sending ? 'true' : 'false'}>${host.t(open.sending ? 'academy.sendingAnswers' : 'academy.sendAnswers')}</button>
      <p id="exam-note" class="note" part="exam-note">${host.t('academy.examNote')}</p>
    </div>
  </form>`;
}

/** Its words are in the language of the article; what the academy says of it, in that of the page. */
function renderQuestion(host: AcademyHost, taker: ExamTaker, question: AskedQuestion, { place, count, missing }: { readonly place: number; readonly count: number; readonly missing: boolean }): TemplateResult {
  const { id, kind, text, options } = question;
  const [several, chosen, own] = [kind === 'SEVERAL', taker.chosenIn(id), host.language];
  const choices = kind === 'TRUE_FALSE' ? [{ id: 'TRUE', text: host.t('academy.isTrue') }, { id: 'FALSE', text: host.t('academy.isFalse') }] : options;
  const describedBy = `${several ? `hint-${id} ` : ''}error-${id}`;
  return html`<li class="card exam-question" part="question">
    <fieldset>
      <legend><span class="hint" lang=${own}>${host.t('academy.questionPlace', { place: String(place), count: String(count) })}</span> ${text}</legend>
      ${several ? html`<p class="hint" id="hint-${id}" lang=${own}>${host.t('academy.several')}</p>` : nothing}
      ${choices.map(
        (option) =>
          html`<label class="exam-option" part="option" lang=${kind === 'TRUE_FALSE' ? own : nothing}
            ><input
              type=${several ? 'checkbox' : 'radio'}
              name=${id}
              aria-describedby=${describedBy}
              aria-invalid=${missing ? 'true' : 'false'}
              .checked=${live(chosen.includes(option.id))}
              @change=${(event: Event) => taker.choose(question, option.id, (event.target as HTMLInputElement).checked)}
            /><span>${option.text}</span></label
          >`,
      )}
      <p class="field-error" id="error-${id}" lang=${own}>${missing ? host.t('academy.unanswered') : nothing}</p>
    </fieldset>
  </li>`;
}

function renderResult(host: AcademyHost, taker: ExamTaker, open: OpenExam, { kind, last, passedAt, attemptsLeft, nextAttemptAt }: CustomerExam, ways: ExamWays): TemplateResult {
  const passed = passedAt !== null;
  const missed = last?.missed ?? [];
  const canTry = !passed && attemptsLeft > 0;
  // The exam of an article is reviewed in it; each question of that of a path, in one of its articles.
  const reviewed = !passed && kind === 'ARTICLE';
  return html`<section class="card completion exam-result" part="exam-result" aria-labelledby="exam-result">
    <h3 id="exam-result" tabindex="-1">${host.t(passed ? 'academy.examPassed' : 'academy.examFailed')}</h3>
    <p part="exam-score">
      ${passed ? host.t('academy.passedOn', { date: formatDay(passedAt, host.language) }) : nothing}
      ${last === null ? nothing : host.t('academy.score', { right: String(last.right), total: String(last.total) })} ${last === null || passed ? nothing : host.t('academy.minimum', { needed: String(last.needed) })}
    </p>
    ${missed.length === 0
      ? nothing
      : html`<h4>${host.t('academy.toReview')}</h4>
          <ul lang=${open.language ?? nothing}>
            ${missed.map(
              ({ text, article }) =>
                html`<li part="missed">
                  ${text}
                  ${article === null || kind === 'ARTICLE'
                    ? nothing
                    : html`<div lang=${host.language}><button type="button" class="quiet" part="review" @click=${() => ways.review(article)}><span>${host.t('academy.reviewIn')} ${article.title}</span></button></div>`}
                </li>`,
            )}
          </ul>`}
    ${nextAttemptAt === null || passed ? nothing : html`<p part="exam-wait">${host.t('academy.noAttempts', { date: formatDayTime(nextAttemptAt, host.language) })}</p>`}
    ${passed ? ways.onwards() : nothing}
    ${canTry || reviewed
      ? html`<div class="exam-actions">
          ${canTry ? html`<button type="button" class="action" part="try-again" @click=${() => taker.tryAgain()}>${host.t('academy.tryAgain')}</button>` : nothing}
          ${reviewed ? html`<button type="button" class="secondary" part="review" @click=${ways.back}>${host.t('academy.reviewArticle')}</button>` : nothing}
        </div>`
      : nothing}
  </section>`;
}
