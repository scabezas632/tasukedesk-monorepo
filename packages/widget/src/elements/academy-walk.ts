import type { AcademyArticle, AcademyPath, OfferedExam } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { formatDay } from '../format/dates.js';
import { WIDE } from './academy-menu.js';
import { isDue, isStarted, nextOf, renderMark, renderProgress, renderLanguage } from './academy-paths.js';
import type { AcademyHost } from './academy-paths.js';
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
  .path-about {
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
  .step-open h3 {
    font-size: 1.25rem;
  }
  .step-open .action {
    justify-self: start;
    min-width: min(7.5rem, 100%);
    margin-top: var(--_space-2);
  }
  .path-receives {
    display: grid;
    gap: var(--_space-4);
    max-width: 19.5rem;
  }
  .path-receives h3 {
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
const openStep = (host: AcademyHost, title: string, about: string, language: string | undefined, button: TemplateResult): TemplateResult =>
  html`<div class="card step-open">
    <p class="next-path">${host.t('academy.upNext')}</p>
    <h3 lang=${language ?? nothing}>${title}</h3>
    <p class="next-about" lang=${language ?? nothing}>${about}</p>
    ${renderLanguage(host, language)} ${button}
  </div>`;

export function renderSteps(host: AcademyHost, path: AcademyPath, ways: WalkWays): TemplateResult {
  const { exam, finishedAt } = path;
  const next = finishedAt === null ? nextOf(path.articles, -1) : undefined;
  const examNext = finishedAt === null && next === undefined && isDue(exam);
  const label = isStarted(path) ? 'academy.pathContinue' : 'academy.pathStart';
  const onwards = (part: string, text: string, article: string | undefined, go: (origin: Element) => void): TemplateResult =>
    html`<button type="button" class="action" part=${part} data-article=${article ?? nothing} @click=${(event: Event) => go(event.currentTarget as Element)}>${text}${chevron('')}</button>`;
  const articles = path.articles.map((article, index) => {
    const mark = article.completion === null ? index + 1 : check('');
    if (article.id === next?.id) {
      return step(mark, openStep(host, article.title, article.summary, article.language, onwards('path-continue', host.t(label), article.id, (row) => ways.open(article, row))), true);
    }
    return step(
      mark,
      html`<button type="button" class="card row" part="article-button" data-article=${article.id} lang=${article.language} @click=${(event: Event) => ways.open(article, event.currentTarget as Element)}>
        <span class="article-title">${article.title}</span> ${renderLanguage(host, article.language)} ${article.completion === null ? nothing : html`<span lang=${host.language}>${renderMark(host, article)}</span>`}
      </button>`,
    );
  });
  const examMark = exam?.passedAt === null ? path.articles.length + 1 : check('');
  return html`<ol class="walk">
    ${articles}
    ${exam === null
      ? nothing
      : examNext
        ? step(examMark, openStep(host, host.t('academy.exam'), shortExam(host, exam), undefined, onwards('path-continue', host.t('academy.takeExam'), undefined, ways.take)), true)
        : step(
            examMark,
            html`<button type="button" class="card row" part="path-exam" @click=${(event: Event) => ways.take(event.currentTarget as Element)}>
              <span class="article-title">${host.t('academy.exam')}</span> <span class="row-about">${shortExam(host, exam)}</span>
              ${exam.passedAt === null ? nothing : html`<span class="article-mark">${check('')}${host.t('academy.passed')}</span>`}
            </button>`,
          )}
    ${path.givesCertificate
      ? step(
          award(''),
          finishedAt === null
            ? html`<div class="card row"><span class="step-title">${host.t('academy.yourCertificate')}</span> <span class="row-about">${host.t('academy.atTheEnd')}</span></div>`
            : html`<button type="button" class="card row" part="see-certificate" @click=${(event: Event) => ways.certificate(event.currentTarget as Element)}>
                <span class="article-title">${host.t('academy.yourCertificate')}</span> <span class="row-about">${host.t('academy.seeCertificate')}</span>
              </button>`,
        )
      : nothing}
  </ol>`;
}

/** Who the certificate of a path is of: the academy that gives it, and the name in the one they earned, when the academy knows it. */
export interface Receiver {
  readonly academyName: string;
  readonly name: string | undefined;
}

/** «Lo que recibes al terminar»: the certificate the path gives, with the look of its product, which once finished is theirs and opens. */
export function renderReceives(host: AcademyHost, path: AcademyPath, { academyName, name }: Receiver, ways: WalkWays): TemplateResult | typeof nothing {
  const { finishedAt, exam, title, certificateLook } = path;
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
      ? html`<p class="visually-hidden">${host.t('academy.sheetAbout', { path: title })}</p>
          ${sheet}`
      : html`<button type="button" class="sheet-button" aria-label=${host.t('academy.seePathCertificate')} @click=${(event: Event) => ways.certificate(event.currentTarget as Element)}>${sheet}</button>`}`;
}

/**
 * A path as the customer walks it (ADR-0170 §5): its steps joined by a line, the next one open, its exam and its certificate at the end, and beside it what they get. `note` is who sees what they
 * open: at the foot of that column, or under the title when there is none. Parts `path-description`, `path-progress`, `path-articles`, `article-button`, `path-continue`, `path-exam`,
 * `see-certificate`, `path-receives` and `certificate-sheet`.
 */
export function renderWalk(host: AcademyHost, path: AcademyPath, receiver: Receiver, note: TemplateResult, ways: WalkWays): TemplateResult {
  const { givesCertificate, finishedAt } = path;
  return html`<p class="path-about" part="path-description" lang=${path.language}>${path.description}</p>
    ${finishedAt === null ? nothing : html`<p class="progress" part="path-progress">${renderProgress(host, { ...path, articleCount: path.articles.length })}</p>`}
    ${givesCertificate ? nothing : note}
    <div class="walk-layout ${givesCertificate ? 'with-aside' : ''}">
      <section part="path-articles" aria-label=${path.title}>${renderSteps(host, path, ways)}</section>
      ${givesCertificate ? html`<aside class="path-receives" part="path-receives" aria-labelledby="receives-title">${renderReceives(host, path, receiver, ways)} ${note}</aside>` : nothing}
    </div>`;
}
