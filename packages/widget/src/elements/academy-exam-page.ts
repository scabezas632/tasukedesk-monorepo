import type { AskedQuestion, CustomerExam } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { keyed } from 'lit/directives/keyed.js';
import { live } from 'lit/directives/live.js';
import { formatDay, formatDayTime } from '../format/dates.js';
import { translateAcademy } from '../i18n/academy-messages.js';
import type { Locale } from '../i18n/messages.js';
import { renderSeeCertificate } from './academy-certificates.js';
import { renderCrumbs } from './academy-crumbs.js';
import type { ExamTaker, OpenExam } from './academy-exam.js';
import { WIDE } from './academy-menu.js';
import type { AcademyHost } from './academy-courses.js';
import { renderLanguage } from './academy-courses.js';
import { renderUnread } from './academy-read.js';
import { step } from './academy-walk.js';
import { back, check, chevron } from './icons.js';

export const examStyles = css`
  .exam {
    display: grid;
    gap: var(--_space-2);
  }
  .exam h3 {
    font-size: 0.875rem;
  }
  .exam-page {
    flex: 1;
    display: flex;
    flex-direction: column;
  }
  .view.article-view.exam-view {
    flex: 1;
    display: flex;
    flex-direction: column;
    width: 100%;
    margin-inline: auto;
    overflow-wrap: anywhere;
  }
  .view.exam-view h2 {
    font-size: 1.5rem;
    letter-spacing: -0.01em;
  }
  .exam-news {
    font-weight: 600;
  }
  /* Where the academy is narrow the question is on the page itself, then what the exam takes, and the buttons in a bar at the foot. */
  .exam-form {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: var(--_space-3);
  }
  .exam-sheet {
    display: contents;
  }
  .exam-top {
    display: contents;
  }
  .exam-place {
    color: var(--_muted);
    font-weight: 600;
  }
  .exam-line {
    display: flex;
    gap: 0.375rem;
  }
  .exam-line.many {
    gap: 2px;
  }
  .exam-line span {
    flex: 1;
    height: 0.5rem;
    border-radius: 0.25rem;
    background: var(--_line);
  }
  .exam-line .answered {
    background: var(--_muted);
  }
  .exam-line .current {
    background: var(--_ink);
  }
  .exam-form h3 {
    margin-top: var(--_space-1);
    font-size: 1.375rem;
    line-height: 1.35;
    letter-spacing: -0.01em;
  }
  /* Its place and the way back stay in sight over it. */
  #exam-step {
    scroll-margin-block-start: calc(9rem + var(--tasuke-academy-top, 0px));
  }
  .exam-question {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-3);
    min-width: 0;
    margin: 0;
    padding: 0;
    border: 0;
  }
  /* The whole box answers, not the control alone, which stays beside the first line of a long one. */
  .exam-option {
    display: flex;
    align-items: flex-start;
    gap: var(--_space-3);
    min-height: 3.5rem;
    padding: calc((3.5rem - 1.5em) / 2 - 1px) var(--_space-4);
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
    background: var(--_card);
    cursor: pointer;
  }
  .exam-option:hover {
    background: var(--_hover);
  }
  .exam-option.chosen {
    border-color: var(--_accent);
    background: var(--_status-tint);
    font-weight: 700;
  }
  .exam-option input {
    flex: none;
    width: 1.375rem;
    height: 1.375rem;
    margin: calc((1.5em - 1.375rem) / 2) 0 0;
    accent-color: var(--_accent);
  }
  .exam-option span {
    min-width: 0;
  }
  .exam-answers {
    border: 1px solid var(--_line);
    border-radius: var(--_radius-card);
    background: var(--_card);
  }
  .row.answer {
    --_mark: 1.75rem;
    flex-wrap: nowrap;
    padding-block: var(--_space-3);
  }
  .answer .stage-mark {
    flex: none;
  }
  .answer-text {
    flex: 1;
    display: grid;
    gap: var(--_space-1);
    min-width: 0;
  }
  .answer-question {
    font-weight: 600;
  }
  .answer .row-about {
    display: block;
  }
  .exam-moves {
    position: sticky;
    inset-block-end: max(var(--_space-2), env(safe-area-inset-bottom, 0px));
    z-index: 1;
    order: 1;
    display: flex;
    flex-wrap: wrap;
    gap: var(--_space-2) var(--_space-3);
    margin: auto calc(-1 * var(--_space-4)) 0;
    padding: var(--_space-3) var(--_space-4);
    border-radius: var(--_radius-card);
    background: var(--_card);
    box-shadow: var(--_elevation-raised), var(--_elevation-flat);
  }
  /* A long label takes two lines before the buttons do. */
  .exam-moves button {
    flex: 1 1 auto;
    width: min-content;
  }
  .exam-moves .action {
    flex-grow: 2;
  }
  .exam-moves svg {
    display: none;
  }
  .exam-moves .field-error {
    flex: 1 0 100%;
  }
  /* What takes the focus is never left behind the bar. */
  .exam-form :is(button, input, [tabindex]) {
    scroll-margin-block-end: 8rem;
  }
  .exam-steps {
    display: contents;
  }
  .exam-title,
  .exam-list,
  .exam-steps > .side-step {
    display: none;
  }
  .exam-about,
  .exam-note {
    display: inline;
    color: var(--_muted);
    font-size: 0.875rem;
  }
  .exam-result {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-4);
    max-width: 46.5rem;
  }
  .exam-result .head p {
    color: var(--_muted);
    font-size: 0.875rem;
  }
  .exam-after {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-3);
  }
  .exam-after .course-done:not(:empty) {
    flex: 1 0 100%;
  }
  .exam-after button {
    text-align: start;
  }
  .exam-result h3 {
    font-size: 1.125rem;
  }
  .to-review {
    margin-top: var(--_space-2);
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-3);
  }
  .review-card {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-2) var(--_space-4);
    padding: 0.875rem var(--_space-4) 0.875rem 1.25rem;
  }
  .review-about {
    flex: 1 1 14rem;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    color: var(--_muted);
    font-size: 0.875rem;
  }
  .review-about :is(h3, h4) {
    margin: 0;
    color: var(--_ink);
    font-family: var(--_font-heading);
    font-size: 0.9375rem;
    font-weight: 700;
    line-height: 1.5;
  }
  .review-about ul {
    margin: 0;
    padding-inline-start: 1.125rem;
  }
  @container ${WIDE} {
    .view.article-view.exam-view {
      max-width: 72rem;
    }
    .exam-form {
      flex: none;
      display: grid;
      grid-template-columns: minmax(0, 1fr) 19.5rem;
      align-items: start;
      gap: 2rem;
    }
    .exam-sheet {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 0.875rem;
      padding: 1.75rem 2rem;
    }
    .exam-answers {
      border-radius: var(--_radius-control);
    }
    .exam-moves {
      position: static;
      justify-content: space-between;
      margin: var(--_space-3) 0 0;
      padding: 0;
      border-radius: 0;
      background: none;
      box-shadow: none;
    }
    .exam-moves :is(.action, .secondary) {
      flex: none;
      width: auto;
      max-width: 100%;
    }
    .exam-moves .action {
      margin-inline-start: auto;
    }
    .exam-moves svg {
      display: block;
    }
    .exam-form :is(button, input, [tabindex]) {
      scroll-margin-block-end: 0;
    }
    /* It stays in sight while a long question goes by, as the menu of the academy does. */
    .exam-side {
      position: sticky;
      inset-block-start: calc(var(--tasuke-academy-top, 0px) + var(--_space-4));
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--_space-4);
    }
    .exam-steps {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 2px;
      padding: var(--_space-3);
    }
    .exam-title {
      display: block;
      padding: var(--_space-2) var(--_space-3) 0;
      font-family: var(--_font-heading);
      font-size: 1rem;
      font-weight: 800;
      line-height: 1.35;
      letter-spacing: -0.01em;
    }
    .exam-about {
      display: block;
      padding: 0 var(--_space-3) var(--_space-3);
    }
    .exam-note {
      display: block;
    }
    /* A long exam scrolls in its place: what sends it stays in sight. */
    .exam-list {
      position: relative;
      display: grid;
      gap: 2px;
      max-height: min(26rem, 40dvh);
      margin: 0;
      padding: 0;
      overflow-y: auto;
      list-style: none;
    }
    .exam-list.many {
      border-block: 1px solid var(--_line);
    }
    .exam-list .side-step:focus-visible {
      outline-offset: -3px;
    }
    .exam-steps > .side-step {
      display: grid;
    }
    .view.exam-view h2 {
      font-size: 1.75rem;
    }
  }
`;

/** What the customer can do from an exam that only the academy knows how to. */
export interface ExamWays {
  /** To the home of the academy. */
  readonly home: () => void;
  /** To its article or its course. */
  readonly back: () => void;
  /** To the article where a question of the exam of a course is reviewed. */
  readonly review: (article: { readonly id: string; readonly title: string }) => void;
  readonly certificate: (origin: Element) => void;
  /** Where they go on from it once they passed it; `second` when there is something to do first. */
  readonly onwards: (second: boolean) => TemplateResult | typeof nothing;
}

/** Past these the segments over a question are too thin for the space between them. */
const FEW_SEGMENTS = 20;
/** Past these the list beside the question scrolls. */
export const FEW_ROWS = 8;

/** Of a double press only the first counts: what it brought is under the second by then, and that may be an answer. */
const FIRST_PRESS = {
  capture: true,
  handleEvent(event: MouseEvent): void {
    if (event.detail <= 1) return;
    event.preventDefault();
    event.stopPropagation();
  },
} as const;

/** «Examen: {title}», which is in the language of the article. */
const nameOf = (host: AcademyHost, { title, language }: OpenExam): TemplateResult => html`${host.t('academy.examOf')} <span lang=${language ?? nothing}>${title}</span>`;

/** What there is to choose from. The two of «Verdadero o falso» are part of the exam: they are said in the language it came in (ADR-0172 §6). */
const optionsOf = (language: Locale, { kind, options }: AskedQuestion): AskedQuestion['options'] =>
  kind === 'TRUE_FALSE' ? [{ id: 'TRUE', text: translateAcademy(language, 'academy.isTrue') }, { id: 'FALSE', text: translateAcademy(language, 'academy.isFalse') }] : options;

/** The language the exam came in, which is what its words are said in. An API before ADR-0172 does not say it: it is that of its article or its course. */
const spokenIn = (host: AcademyHost, open: OpenExam, { language }: CustomerExam): Locale => language ?? (open.language as Locale | undefined) ?? host.language;

/**
 * The exam, in place of its article or its course (ADR-0170 §6): its questions, one at a time, then what was answered before it is sent; or how the last attempt went, with what to do about it. Its
 * title is on screen beside the questions, and only for who listens as the title of the page. Parts: `exam-news`, those of the questions (`question-place`, `question`, `option`, `answers`, `answer`,
 * `exam-error`, `previous-question`, `next-question`, `send-answers`, `exam-steps`, `exam-about`, `exam-step`, `exam-note`) and those of the result (`exam-result`, `exam-score`, `missed`, `review`,
 * `exam-wait`, `see-certificate`, `try-again`).
 */
export function renderExam(host: AcademyHost, taker: ExamTaker, open: OpenExam, ways: ExamWays): TemplateResult {
  const { content, asking, news, title, language } = open;
  const result = content.kind === 'ready' && !asking;
  return html`<div class="exam-page" @click=${FIRST_PRESS}>
    <div class="view article-view exam-view">
      ${renderCrumbs(host, { home: ways.home, place: { name: title, language, go: ways.back }, current: host.t('academy.exam') })}
      ${result ? nothing : html`<h2 id="exam-name" class=${content.kind === 'error' ? '' : 'visually-hidden'} tabindex="-1">${nameOf(host, open)}</h2>`}
      ${content.kind === 'ready' ? renderLanguage(host, content.value.language) : nothing}
      <p class="exam-news" part="exam-news" role="status">${news === undefined ? nothing : host.t(news)}</p>
      ${content.kind !== 'ready' ? renderUnread(host, content, () => taker.retry()) : asking ? renderForm(host, taker, open, content.value) : renderResult(host, taker, open, content.value, ways)}
    </div>
  </div>`;
}

function renderForm(host: AcademyHost, taker: ExamTaker, open: OpenExam, exam: CustomerExam): TemplateResult {
  const [{ at }, { questions }] = [open, exam];
  const language = spokenIn(host, open, exam);
  const [question, count, left] = [questions[at], questions.length, taker.unanswered];
  const goOn = (event: Event): void => {
    event.preventDefault();
    taker.goOn();
  };
  const place = question === undefined ? host.t('academy.answeredCount', { answered: String(count - left.length), count: String(count) }) : host.t('academy.questionPlace', { place: String(at + 1), count: String(count) });
  // Each question is drawn anew, so its title takes the focus even from that of the one before.
  return html`<form class="exam-form" @submit=${goOn}>
    <div class="card exam-sheet">
      ${keyed(
        question?.id ?? 'answers',
        html`<div class="exam-top">
            <p id="exam-place" class="exam-place" part="question-place">${place}</p>
            <div class="exam-line ${count > FEW_SEGMENTS ? 'many' : ''}" aria-hidden="true">${questions.map((one, index) => html`<span class=${index === at ? 'current' : left.includes(one) ? '' : 'answered'}></span>`)}</div>
          </div>
          <h3 id="exam-step" tabindex="-1" aria-describedby="exam-place" lang=${question === undefined ? nothing : (language ?? nothing)}>${question?.text ?? host.t('academy.checkTitle')}</h3>
          ${question === undefined ? renderAnswers(host, taker, language, questions, open.sending) : renderQuestion(host, taker, question, language)}`,
      )}
      ${renderMoves(host, taker, open, count)}
    </div>
    ${renderSide(host, taker, open, exam)}
  </form>`;
}

/** Its words are in the language the exam came in; what the academy says of it, in that of the page. */
function renderQuestion(host: AcademyHost, taker: ExamTaker, question: AskedQuestion, language: Locale): TemplateResult {
  const { id, kind } = question;
  const [several, chosen] = [kind === 'SEVERAL', taker.chosenIn(id)];
  return html`<fieldset class="exam-question" part="question" lang=${language ?? nothing} aria-labelledby="exam-place exam-step" aria-describedby=${several ? 'exam-hint' : nothing}>
    ${several ? html`<p class="hint" id="exam-hint" lang=${host.language}>${host.t('academy.several')}</p>` : nothing}
    ${optionsOf(language, question).map(
      (option) =>
        html`<label class="exam-option ${chosen.includes(option.id) ? 'chosen' : ''}" part="option"
          ><input
            type=${several ? 'checkbox' : 'radio'}
            name=${id}
            .checked=${live(chosen.includes(option.id))}
            @change=${(event: Event) => taker.choose(question, option.id, (event.target as HTMLInputElement).checked)}
          /><span>${option.text}</span></label
        >`,
    )}
  </fieldset>`;
}

/** Every question with its answer, which leads to it, or with the word that it has none. */
function renderAnswers(host: AcademyHost, taker: ExamTaker, language: Locale, questions: readonly AskedQuestion[], sending: boolean): TemplateResult {
  return html`<ol class="rows exam-answers" part="answers" lang=${language}>
    ${questions.map((question, index) => {
      const ids = taker.chosenIn(question.id);
      const missing = ids.length === 0;
      const chosen = optionsOf(language, question).filter(({ id }) => ids.includes(id));
      return html`<li>
        <button type="button" class="row answer ${missing ? 'missing' : ''}" part="answer" aria-disabled=${sending ? 'true' : 'false'} @click=${() => taker.goTo(index, true)}>
          <span class="stage-mark" aria-hidden="true">${missing ? index + 1 : check('')}</span>
          <span class="answer-text"
            ><span class="answer-question">${question.text}</span>
            ${missing
              ? html`<span class="field-error" lang=${host.language}>${host.t('academy.unanswered')}</span>`
              : html`<span class="row-about">${chosen.map(({ text }) => text).join(' · ')}</span>`}</span
          >
          ${chevron('')}
        </button>
      </li>`;
    })}
  </ol>`;
}

/** The two ways from a question, with why it could not be sent. */
function renderMoves(host: AcademyHost, taker: ExamTaker, { at, fixing, checked, sending, problem }: OpenExam, count: number): TemplateResult {
  const [sends, disabled] = [at === count, sending ? 'true' : 'false'];
  const error = checked ? host.t('academy.unansweredCount', { count: String(taker.unanswered.length) }) : problem === undefined ? undefined : host.t(problem);
  const label = sends ? (sending ? 'academy.sendingAnswers' : 'academy.sendAnswers') : fixing || at === count - 1 ? 'academy.checkAnswers' : 'academy.nextQuestion';
  return html`<div class="exam-moves">
    ${error === undefined ? nothing : html`<p class="field-error" part="exam-error" role="alert">${error}</p>`}
    ${at === 0 ? nothing : html`<button type="button" class="secondary" part="previous-question" aria-disabled=${disabled} @click=${() => taker.goTo(at - 1)}>${back('')}${host.t('academy.previousQuestion')}</button>`}
    <button type="submit" class="action" part=${sends ? 'send-answers' : 'next-question'} aria-describedby=${sends ? 'exam-note' : nothing} aria-disabled=${disabled}>${host.t(label)}${sends ? nothing : chevron('')}</button>
  </div>`;
}

/** «Se aprueba con 3 de 4. Te quedan 3 intentos hoy.» */
export const sayTerms = (host: AcademyHost, { needed, questionCount, attemptsLeft }: CustomerExam): string =>
  `${host.t('academy.examNeeds', { needed: String(needed), count: String(questionCount) })} ${host.t(attemptsLeft === 1 ? 'academy.oneAttemptToday' : 'academy.manyAttemptsToday', { count: String(attemptsLeft) })}`;

/** What the exam takes, its questions with those that have an answer, and who sees what, said before anything is kept (§10). */
function renderSide(host: AcademyHost, taker: ExamTaker, open: OpenExam, exam: CustomerExam): TemplateResult {
  const { questions } = exam;
  const row = (at: number, mark: TemplateResult | number, key: 'questionNumber' | 'questionAnswered' | 'checkAndSend'): TemplateResult =>
    html`<button type="button" class="side-step" part="exam-step" aria-current=${open.at === at ? 'step' : nothing} aria-disabled=${open.sending ? 'true' : 'false'} @click=${() => taker.goTo(at)}>
      <span class="stage-mark" aria-hidden="true">${mark}</span> <span>${host.t(`academy.${key}`, { place: String(at + 1) })}</span>
    </button>`;
  return html`<aside class="exam-side" aria-labelledby="exam-title">
    <div class="card exam-steps" part="exam-steps">
      <p id="exam-title" class="exam-title">${nameOf(host, open)}</p>
      <p class="exam-about" part="exam-about">${sayTerms(host, exam)}</p>
      <ol class="exam-list ${questions.length > FEW_ROWS ? 'many' : ''}">
        ${questions.map(({ id }, index) => {
          const answered = index !== open.at && taker.chosenIn(id).length > 0;
          return html`<li>${row(index, answered ? check('') : index + 1, answered ? 'questionAnswered' : 'questionNumber')}</li>`;
        })}
      </ol>
      ${row(questions.length, check(''), 'checkAndSend')}
    </div>
    <p id="exam-note" class="exam-note" part="exam-note">${host.t('academy.examNote')}</p>
  </aside>`;
}

/** What was missed that is reviewed in the same article; without one, what no article explains. */
interface ToReview {
  readonly article: { readonly id: string; readonly title: string } | null;
  readonly questions: readonly string[];
}

/** By article, in the order they were asked. The exam of an article is reviewed in it; each question of that of a course, in one of its articles. */
function toReview({ id, title }: OpenExam, { kind, last }: CustomerExam): readonly ToReview[] {
  const groups = new Map<string, ToReview>();
  for (const missed of last?.missed ?? []) {
    const article = kind === 'ARTICLE' ? { id, title } : missed.article;
    const key = article?.id ?? '';
    groups.set(key, { article, questions: [...(groups.get(key)?.questions ?? []), missed.text] });
  }
  return [...groups.values()].sort((a, b) => Number(a.article === null) - Number(b.article === null));
}

/** `heading`: its title, at the level of where it goes. `weight`: how much its button does. */
function renderReview(host: AcademyHost, { article, questions }: ToReview, language: string | undefined, heading: (title: string) => TemplateResult, id: string, weight: string, open: (article: NonNullable<ToReview['article']>) => void): TemplateResult {
  const [first, ...others] = questions;
  const title = article === null ? host.t(others.length === 0 ? 'academy.reviewOneQuestion' : 'academy.reviewQuestions') : host.t('academy.reviewOf', { title: article.title });
  return html`<div class="card review-card">
    <div class="review-about">
      ${heading(title)}
      ${others.length === 0
        ? html`<p>${host.t('academy.missedOne')} <span part="missed" lang=${language ?? nothing}>${first}</span></p>`
        : html`<p>${host.t('academy.missedMany', { count: String(questions.length) })}</p>
            <ul lang=${language ?? nothing}>
              ${questions.map((question) => html`<li part="missed">${question}</li>`)}
            </ul>`}
    </div>
    ${article === null ? nothing : html`<button type="button" id="open-${id}" class=${weight} part="review" aria-labelledby="open-${id} ${id}" @click=${() => open(article)}>${host.t('academy.openToReview')}</button>`}
  </div>`;
}

function renderResult(host: AcademyHost, taker: ExamTaker, open: OpenExam, exam: CustomerExam, ways: ExamWays): TemplateResult {
  const { kind, last, passedAt, needed, attemptsLeft, nextAttemptAt, hasCertificate } = exam;
  const reviews = toReview(open, exam);
  const review = kind === 'ARTICLE' ? ways.back : ways.review;
  const score = last === null ? nothing : host.t('academy.score', { right: String(last.right), total: String(last.total) });
  const head = (title: string, about: TemplateResult): TemplateResult =>
    html`<div class="head">
      <h2 id="exam-result" tabindex="-1">${title}</h2>
      <p part="exam-score">${about}</p>
    </div>`;
  if (passedAt !== null) {
    return html`<section class="exam-result" part="exam-result" aria-labelledby="exam-result">
      ${head(host.t('academy.examPassed'), html`${host.t('academy.passedOn', { date: formatDay(passedAt, host.language) })} ${score}`)}
      <div class="exam-after">${hasCertificate ? renderSeeCertificate(host, 'action', ways.certificate) : nothing} ${ways.onwards(hasCertificate)}</div>
      ${reviews.length === 0
        ? nothing
        : html`<div class="to-review">
            <h3>${host.t('academy.toReview')}</h3>
            ${reviews.map((one, index) => renderReview(host, one, spokenIn(host, open, exam), (title) => html`<h4 id="review-${index}">${title}</h4>`, `review-${index}`, 'secondary', review))}
          </div>`}
    </section>`;
  }
  const away = (last?.needed ?? needed) - (last?.right ?? 0);
  const today = attemptsLeft === 0 ? 'academy.noAttempts' : attemptsLeft === 1 ? 'academy.comeBackOne' : 'academy.comeBackMany';
  const opens = reviews.some(({ article }) => article !== null);
  return html`<section class="exam-result" part="exam-result" aria-labelledby="exam-result">
    ${head(
      host.t(away === 1 ? 'academy.oneAway' : 'academy.manyAway', { count: String(away) }),
      html`${score} ${host.t('academy.minimum', { needed: String(last?.needed ?? needed) })} ${host.t(today, { count: String(attemptsLeft) })}`,
    )}
    <ol class="walk">
      ${reviews.map((one, index) =>
        step(index + 1, renderReview(host, one, spokenIn(host, open, exam), (title) => html`<h3 id="review-${index}">${title}</h3>`, `review-${index}`, index === 0 ? 'action' : 'secondary', review), index === 0 ? 'current' : undefined),
      )}
      ${step(
        reviews.length + 1,
        html`<div class="card review-card">
          <div class="review-about">
            <h3>${host.t('academy.takeAgain')}</h3>
            ${attemptsLeft > 0
              ? html`<p>${host.t('academy.takeAgainNow')}</p>`
              : nextAttemptAt === null
                ? nothing
                : html`<p part="exam-wait">${host.t('academy.nextAttempt', { date: formatDayTime(nextAttemptAt, host.language) })}</p>`}
          </div>
          ${attemptsLeft > 0 ? html`<button type="button" class=${opens ? 'secondary' : 'action'} part="try-again" @click=${() => taker.tryAgain()}>${host.t('academy.tryAgain')}</button>` : nothing}
        </div>`,
        reviews.length === 0 ? 'current' : undefined,
      )}
    </ol>
  </section>`;
}
