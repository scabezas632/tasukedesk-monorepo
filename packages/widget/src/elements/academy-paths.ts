import type { AcademyArticle, AcademyPathSummary, OfferedExam } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { formatDay } from '../format/dates.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import type { Locale } from '../i18n/messages.js';
import { award, check, chevron, info } from './icons.js';

/** The element these are drawn in: its texts, its language, whether Tasu shows, and what is drawn now. */
export interface AcademyHost extends Pick<HTMLElement, 'shadowRoot'> {
  readonly language: Locale;
  readonly tasuOn: boolean;
  t(key: AcademyKey, params?: Readonly<Record<string, string>>): string;
}

export const pathStyles = css`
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
  /* The place of an article in its path, or that it was completed. */
  .articles ol .article-button {
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: start;
  }
  .articles ol .article-button > * {
    grid-column: 2;
  }
  .articles ol .article-button > svg {
    grid-column: 3;
    align-self: center;
  }
  .articles ol .article-button > .step {
    grid-column: 1;
    grid-row: 1 / span 3;
    display: grid;
    place-items: center;
    width: 1.5rem;
    height: 1.5rem;
    border: 1px solid var(--_edge);
    border-radius: 50%;
    color: var(--_muted);
    font-size: 0.75rem;
    font-weight: 700;
  }
  .step svg {
    width: 1rem;
    height: 1rem;
  }
  /* A phone with its text at twice the size has no room for it beside the title. */
  .articles ol li {
    container-type: inline-size;
  }
  @container (width < 12rem) {
    .articles ol .article-button {
      grid-template-columns: minmax(0, 1fr) auto;
    }
    .articles ol .article-button > *,
    .articles ol .article-button > .step {
      grid-area: auto / 1;
    }
    .articles ol .article-button > svg {
      grid-area: 1 / 2 / span 4;
    }
  }
  /* The place of a completed article is a check already. */
  .step ~ .article-mark svg {
    display: none;
  }
`;

/** «1 artículo», «5 artículos». */
export const countOf = (host: AcademyHost, count: number): string => (count === 1 ? host.t('academy.oneArticle') : host.t('academy.manyArticles', { count: String(count) }));

/** Whether there is an exam the customer has not passed (ADR-0170 §6). */
export const isDue = (exam: OfferedExam | null): exam is OfferedExam => exam !== null && exam.passedAt === null;

/** Whether the customer did something of a path: its articles may come after its exam. */
export const isStarted = ({ completedCount, exam }: Pick<AcademyPathSummary, 'completedCount' | 'exam'>): boolean => completedCount > 0 || (exam !== null && exam.passedAt !== null);

/**
 * How far the customer is in a path: what it has, how many of its articles they completed, that only its exam is left, or the day they finished it. The bar only repeats the words. Until then
 * it says that it gives a certificate, when it does (§7).
 */
export function renderProgress(host: AcademyHost, { articleCount, completedCount, finishedAt, exam, givesCertificate }: Pick<AcademyPathSummary, 'articleCount' | 'completedCount' | 'finishedAt' | 'exam' | 'givesCertificate'>): TemplateResult {
  if (finishedAt !== null) return html`${check('')}${host.t('academy.pathFinished', { date: formatDay(finishedAt, host.language) })}`;
  const gives = givesCertificate ? html` <span class="gives">${award('')}${host.t('academy.withCertificate')}</span>` : nothing;
  if (!isStarted({ completedCount, exam })) return html`${exam === null ? countOf(host, articleCount) : host.t('academy.articlesAndExam', { articles: countOf(host, articleCount) })}${gives}`;
  const words = completedCount === articleCount && isDue(exam) ? host.t('academy.examLeft') : host.t('academy.pathProgress', { done: String(completedCount), count: String(articleCount) });
  return html`<progress part="progress" aria-hidden="true" value=${completedCount} max=${articleCount}></progress>${words}${gives}`;
}

/** «Rutas» (ADR-0170 §5): all of them, with how far the customer is in each. The API says first the ones they are in the middle of. Parts `paths`, `path-button` and `progress`. */
export function renderPaths(host: AcademyHost, paths: readonly AcademyPathSummary[], open: (path: AcademyPathSummary, row: Element) => void): TemplateResult | typeof nothing {
  if (paths.length === 0) return nothing;
  return html`<section class="card articles untitled" part="paths" aria-label=${host.t('academy.paths')}>
    <ul>
      ${paths.map(
        (path) =>
          html`<li>
            <button type="button" class="article-button" part="path-button" data-path=${path.id} @click=${(event: Event) => open(path, event.currentTarget as Element)}>
              <span class="article-title">${path.title}</span> <span class="article-summary">${path.description}</span> <span class="progress">${renderProgress(host, path)}</span>${chevron('')}
            </button>
          </li>`,
      )}
    </ul>
  </section>`;
}

/** «Completado», or that the article changed since; nothing of one the customer did not complete. */
export function renderMark(host: AcademyHost, { completion }: Pick<AcademyArticle, 'completion'>): TemplateResult | typeof nothing {
  if (completion === null) return nothing;
  return html`<span class="article-mark">${completion.updated ? html`${info('')}${host.t('academy.updated')}` : html`${check('')}${host.t('academy.completed')}`}</span>`;
}

/** The place of an article in its path; a check once it is completed. Only drawn: the list has its own order for whoever hears it. */
export const renderStep = ({ completion }: Pick<AcademyArticle, 'completion'>, index: number): TemplateResult =>
  html`<span class="step" aria-hidden="true">${completion === null ? index + 1 : check('')}</span>`;

/** Where to go on in a path from the article at `at`, or from before the first (−1): the next one that is not completed, and then the ones that were skipped. */
export const nextOf = (articles: readonly AcademyArticle[], at: number): AcademyArticle | undefined =>
  [...articles.slice(at + 1), ...articles.slice(0, Math.max(at, 0))].find(({ completion }) => completion === null);

/** The paths of the home, read again, where they were: the one the customer comes back to did not move. */
export function inPlace(paths: readonly AcademyPathSummary[], before: readonly AcademyPathSummary[]): AcademyPathSummary[] {
  const placeOf = ({ id }: AcademyPathSummary): number => {
    const place = before.findIndex((path) => path.id === id);
    return place === -1 ? before.length : place;
  };
  return [...paths].sort((a, b) => placeOf(a) - placeOf(b));
}
