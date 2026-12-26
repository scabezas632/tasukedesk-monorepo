import type { Academy, AcademyPath, AcademyPathSummary, AcademySectionSummary } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { formatDay } from '../format/dates.js';
import { aboutExam } from './academy-exam.js';
import { countOf, isDue, isStarted, nextOf, renderLanguage, withTitle } from './academy-paths.js';
import type { AcademyHost } from './academy-paths.js';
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
  .next-path {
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
  /* Where the customer is in the path. It is only read: the path is where its articles are opened. */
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

/** How many finished paths the home shows; «Rutas» has them all. */
const FINISHED_SHOWN = 5;
/** What fits in a line, the exam and the certificate at the end included. */
const MAX_STAGES = 6;

type Stage =
  | { readonly kind: 'article'; readonly place: number; readonly title: string; readonly language: string; readonly state: 'done' | 'current' | 'left' }
  | { readonly kind: 'exam'; readonly place: number; readonly state: 'done' | 'current' | 'left' }
  | { readonly kind: 'certificate' }
  /** Several articles in one, before those that are named or after them. */
  | { readonly kind: 'several'; readonly state: 'done' | 'left'; readonly count: number };

/**
 * The path in as few steps as a line has room for: the one the customer goes on with, the ones nearest to it, and what the path ends with. Those that are completed ahead of it say so; the
 * rest are counted together at each end.
 */
function stagesOf({ articles, exam, givesCertificate }: AcademyPath): Stage[] {
  const next = nextOf(articles, -1);
  const at = next === undefined ? articles.length : articles.indexOf(next);
  const named = articles.map(({ title, language, completion }, index): Stage => ({ kind: 'article', place: index + 1, title, language, state: index === at ? 'current' : completion === null ? 'left' : 'done' }));
  const end: Stage[] = [
    ...(exam === null ? [] : [{ kind: 'exam', place: articles.length + 1, state: exam.passedAt !== null ? 'done' : next === undefined ? 'current' : 'left' } as const]),
    ...(givesCertificate ? [{ kind: 'certificate' } as const] : []),
  ];
  const [before, current, after] = [named.slice(0, at), named.slice(at, at + 1), named.slice(at + 1)];
  const room = MAX_STAGES - end.length - current.length;
  const roomAfter = Math.min(after.length, room - Math.min(before.length, 1));
  const roomBefore = Math.min(before.length, room - roomAfter);
  return [
    ...(before.length <= roomBefore ? before : [{ kind: 'several', state: 'done', count: before.length - roomBefore + 1 } as const, ...before.slice(before.length - roomBefore + 1)]),
    ...current,
    ...(after.length <= roomAfter ? after : [...after.slice(0, roomAfter - 1), { kind: 'several', state: 'left', count: after.length - roomAfter + 1 } as const]),
    ...end,
  ];
}

function renderStage(host: AcademyHost, stage: Stage): TemplateResult {
  const drawn = (mark: TemplateResult | number, name: TemplateResult | string, current = false): TemplateResult =>
    html`<li class="stage" part="step" aria-current=${current ? 'step' : nothing}><span class="stage-mark">${mark}</span> <span class="stage-name">${name}</span></li>`;
  if (stage.kind === 'certificate') return drawn(award(''), host.t('academy.certificate'));
  if (stage.kind === 'several') {
    const count = String(stage.count);
    return stage.state === 'done' ? drawn(check(''), host.t('academy.manyCompleted', { count })) : drawn(more(''), host.t('academy.stepsLeft', { count }));
  }
  const name = stage.kind === 'exam' ? html`${host.t('academy.exam')}` : html`<span lang=${stage.language}>${stage.title}</span>`;
  if (stage.state === 'done') return drawn(check(''), html`${name} <span class="visually-hidden">${host.t('academy.completed')}</span>`);
  return drawn(stage.place, name, stage.state === 'current');
}

/** Where the home leads to. */
export interface HomeWays {
  /** On with the path from its next step: an article, or its exam. */
  readonly goOn: (path: AcademyPath, origin: Element) => void;
  readonly seeTopic: (topic: AcademySectionSummary) => void;
  readonly seePath: (path: AcademyPathSummary, origin: Element) => void;
  readonly seePaths: () => void;
}

/**
 * The next step of the customer, by its name (ADR-0170 §5): the article they go on with in the path they are in the middle of, or in the first one there is, and its exam once only that is
 * left. Parts `next-step`, `next-step-button`, `steps` and `step`.
 */
function renderNextStep(host: AcademyHost, path: AcademyPath, goOn: HomeWays['goOn']): TemplateResult | typeof nothing {
  const { exam } = path;
  const next = nextOf(path.articles, -1);
  if (next === undefined && !isDue(exam)) return nothing;
  const started = isStarted(path);
  return html`<section class="card next-step" part="next-step" aria-labelledby="next-step-title">
    <div class="next-text">
      <p class="next-path">${withTitle(host, started ? 'academy.goOnWith' : 'academy.startWith', 'path', path.title, path.language)}</p>
      <h3 id="next-step-title" lang=${next?.language ?? nothing}>${next?.title ?? host.t('academy.pathExam')}</h3>
      <p class="next-about" lang=${next?.language ?? nothing}>${next === undefined && isDue(exam) ? aboutExam(host, exam) : next?.summary}</p>
      ${renderLanguage(host, next !== undefined && next.language !== host.readingLanguage ? next.language : path.language)}
    </div>
    <button type="button" class="action" part="next-step-button" aria-describedby="next-step-title" @click=${(event: Event) => goOn(path, event.currentTarget as Element)}>
      ${host.t(next === undefined ? 'academy.takeExam' : started ? 'academy.pathContinue' : 'academy.pathStart')}${chevron('')}
    </button>
    <ol class="stepper" part="steps" aria-label=${path.title}>
      ${stagesOf(path).map((stage) => renderStage(host, stage))}
    </ol>
  </section>`;
}

/** What the academy says first (ADR-0170 §8): where to go on from, what there is by topic, and what the customer finished. Parts `topics`, `topic-button`, `finished-paths`, `path-button` and `all-paths`. */
export function renderHome(host: AcademyHost, { paths, current, sections }: Academy, { goOn, seeTopic, seePath, seePaths }: HomeWays): TemplateResult {
  const finished = paths.flatMap((path) => (path.finishedAt === null ? [] : [{ path, on: formatDay(path.finishedAt, host.language) }]));
  return html`${current === null ? nothing : renderNextStep(host, current, goOn)}
    ${sections.length === 0
      ? nothing
      : html`<section class="home-part" aria-labelledby="topics-title">
          <h3 id="topics-title">${host.t('academy.topics')}</h3>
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
        </section>`}
    ${finished.length === 0
      ? nothing
      : html`<section class="home-part" part="finished-paths" aria-labelledby="finished-title">
          <h3 id="finished-title">${host.t('academy.finishedPaths')}</h3>
          <ul class="card rows">
            ${finished.slice(0, FINISHED_SHOWN).map(
              ({ path, on }) =>
                html`<li>
                  <button type="button" class="row" part="path-button" data-path=${path.id} @click=${(event: Event) => seePath(path, event.currentTarget as Element)}>
                    <span class="article-title" lang=${path.language}>${path.title}</span> ${renderLanguage(host, path.language)} <span class="row-about">${check('')}${host.t('academy.finishedOn', { date: on })}</span>
                  </button>
                </li>`,
            )}
          </ul>
          ${finished.length > FINISHED_SHOWN
            ? html`<button type="button" class="quiet" part="all-paths" @click=${seePaths}>${host.t('academy.allPaths', { count: String(paths.length) })}</button>`
            : nothing}
        </section>`}`;
}
