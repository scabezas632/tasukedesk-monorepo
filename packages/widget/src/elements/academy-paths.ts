import type { AcademyArticle, AcademyPathSummary, OfferedExam } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { formatDay } from '../format/dates.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import type { Locale } from '../i18n/messages.js';
import { renderFlag } from './article-languages.js';
import { award, check, chevron, info } from './icons.js';

/** The element these are drawn in: its texts, its language, whether Tasu shows, and what is drawn now. */
export interface AcademyHost extends Pick<HTMLElement, 'shadowRoot'> {
  readonly language: Locale;
  /** What the customer reads in, which the marks compare with (ADR-0172 §2). */
  readonly readingLanguage: string;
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
`;

/** «1 artículo», «5 artículos». */
export const countOf = (host: AcademyHost, count: number): string => (count === 1 ? host.t('academy.oneArticle') : host.t('academy.manyArticles', { count: String(count) }));

/** Whether there is an exam the customer has not passed (ADR-0170 §6). */
export const isDue = (exam: OfferedExam | null): exam is OfferedExam => exam !== null && exam.passedAt === null;

/** Whether the customer did something of a path: its articles may come after its exam. */
export const isStarted = ({ completedCount, exam }: Pick<AcademyPathSummary, 'completedCount' | 'exam'>): boolean => completedCount > 0 || (exam !== null && exam.passedAt !== null);

/** How far the customer is in a path they did not finish, in words: what it has, how many of its articles they completed, or that only its exam is left. */
export function aboutPath(host: AcademyHost, { articleCount, completedCount, exam }: Pick<AcademyPathSummary, 'articleCount' | 'completedCount' | 'exam'>): string {
  if (!isStarted({ completedCount, exam })) return exam === null ? countOf(host, articleCount) : host.t('academy.articlesAndExam', { articles: countOf(host, articleCount) });
  return completedCount === articleCount && isDue(exam) ? host.t('academy.examLeft') : host.t('academy.pathProgress', { done: String(completedCount), count: String(articleCount) });
}

/**
 * How far the customer is in a path: what it has, how many of its articles they completed, that only its exam is left, or the day they finished it. The bar only repeats the words. Until then
 * it says that it gives a certificate, when it does (§7).
 */
export function renderProgress(host: AcademyHost, { articleCount, completedCount, finishedAt, exam, givesCertificate }: Pick<AcademyPathSummary, 'articleCount' | 'completedCount' | 'finishedAt' | 'exam' | 'givesCertificate'>): TemplateResult {
  if (finishedAt !== null) return html`${check('')}${host.t('academy.pathFinished', { date: formatDay(finishedAt, host.language) })}`;
  const gives = givesCertificate ? html` <span class="gives">${award('')}${host.t('academy.withCertificate')}</span>` : nothing;
  const words = aboutPath(host, { articleCount, completedCount, exam });
  if (!isStarted({ completedCount, exam })) return html`${words}${gives}`;
  return html`<progress part="progress" aria-hidden="true" value=${completedCount} max=${articleCount}></progress>${words}${gives}`;
}

/** «En español» or «En inglés» of what comes in another language than the reading one (ADR-0172 §2). Part `article-language-mark`. */
export function renderLanguage(host: AcademyHost, language: string | undefined): TemplateResult | typeof nothing {
  if (language === undefined || language === host.readingLanguage) return nothing;
  return html`<span class="article-mark language-mark" part="article-language-mark" lang=${host.language}>${renderFlag(language)}${host.t(language === 'en' ? 'academy.inEnglish' : 'academy.inSpanish')}</span>`;
}

/** The academy's words around a title that may come in another language, which keeps its own `lang`. `slot` is the placeholder the title fills. */
export function withTitle(host: AcademyHost, key: AcademyKey, slot: string, title: string, language: string | undefined): TemplateResult {
  const [before, after = ''] = host.t(key, { [slot]: '\u0000' }).split('\u0000');
  return html`${before}<span lang=${language ?? nothing}>${title}</span>${after}`;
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
              <span class="article-title" lang=${path.language}>${path.title}</span> <span class="article-summary" lang=${path.language}>${path.description}</span>
              <span class="progress">${renderProgress(host, path)} ${renderLanguage(host, path.language)}</span>${chevron('')}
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
