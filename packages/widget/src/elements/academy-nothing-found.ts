import type { Academy, FoundArticle } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { AcademyHost } from './academy-courses.js';
import { renderTopics } from './academy-home.js';
import type { HomeWays } from './academy-home.js';
import { WIDE } from './academy-menu.js';
import { renderExcerpt } from './academy-search.js';
import type { Found } from './academy-search.js';
import { renderTitles } from './academy-topic.js';
import type { OpenRow } from './academy-topic.js';
import { renderTasu } from './state-view.js';

/** A search of a portal that finds nothing (ADR-0186): what each of its words finds, the topics, and the ways out of the page around. */
export const nothingFoundStyles = css`
  .none-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-2) clamp(1rem, 3cqi, 1.5rem);
  }
  .none-head .tasu {
    flex: none;
  }
  /* With large text on a small phone it goes under Tasu: beside it, its words would be cut. */
  .none-head .head {
    flex: 1 1 11.5em;
  }
  .cover-page .cover-head .none-head .head h2 {
    font-size: 1.375rem;
    line-height: 1.15;
    letter-spacing: -0.02em;
    overflow-wrap: break-word;
  }
  .none-ways {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2.25rem 2rem;
  }
  @container page (width >= 46em) {
    .none-ways:has(.elsewhere) {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .cover-page .none-ways:has(.elsewhere) .topics {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @container ${WIDE} {
    .cover-page .cover-head .none-head .head h2 {
      font-size: 1.875rem;
    }
  }
  .elsewhere {
    align-content: start;
  }
  .elsewhere-ways {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-3);
    padding: 1.5rem;
    border-radius: var(--_radius-card);
    background: var(--_header-bg);
    color: var(--_header-ink);
  }
  .elsewhere-ways p {
    flex: 1 0 100%;
    font-size: 1.0625rem;
    line-height: 1.5;
  }
  /* What is slotted is of the page around, whose rules for a link win over these otherwise. */
  .elsewhere-ways ::slotted(*) {
    display: inline-flex !important;
    align-items: center;
    min-height: var(--_tap);
    padding: 0 1.25rem;
    border-radius: var(--_radius-control);
    background: var(--_product-highlight, var(--_header-ink));
    color: var(--_product-highlight-ink, var(--_header-bg)) !important;
    font-weight: 700;
    text-decoration: none !important;
  }
  .elsewhere-ways ::slotted(:hover) {
    text-decoration: underline !important;
    text-underline-offset: 0.25em;
  }
  .elsewhere-ways ::slotted(:focus-visible) {
    outline: 3px solid var(--_header-ink) !important;
    outline-offset: 2px !important;
  }
`;

/** Where the page around puts its ways out. */
export const ELSEWHERE = 'elsewhere';

const SHORTEST = 3;
const MOST_WORDS = 3;
const MOST_ARTICLES = 3;
/** Words that say nothing of what is looked for, without accents: those of `COMMON` in the API's `article-terms.ts` that are long enough, and some of a question. */
const COMMON = new Set(
  (
    'que para por con sin los las una uno unos del como esta este esto estos estas ese esa eso pero sus son hay mas muy ser fue era han nos les cuando donde porque desde hasta sobre entre tambien solo ' +
    'todo todos toda cada otra otro algo nada bien mal aqui ahi alli hoy ayer tengo tiene tienen puedo puede pueden quiero necesito debo debe hacer hace haciendo hago cual ' +
    'the and for with that this these those from you your are not can cannot how what when where why which have has had was were but need want does did get our out any all'
  ).split(' '),
);
const plain = (word: string): string => word.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** The words worth looking for one by one, as they were written and in that order: the longest ones, which say the most. None of a search of one word, which is that very search. */
export function wordsApart(words: string): readonly string[] {
  const written = words.match(/[\p{L}\p{N}]+/gu) ?? [];
  if (written.length < 2) return [];
  const each = new Map(written.toReversed().map((word) => [plain(word), word]));
  const telling = [...each].filter(([word]) => word.length >= SHORTEST && !COMMON.has(word)).map(([, word]) => word);
  const kept = new Set(telling.toSorted((one, other) => other.length - one.length).slice(0, MOST_WORDS));
  return written.filter((word) => kept.delete(word));
}

/** What each word finds by itself, an article under the first that finds it. A word that cannot be looked for is left out: the search already has its answer. */
export async function lookApart(words: string, look: (word: string) => Promise<readonly FoundArticle[]>): Promise<readonly Found[]> {
  const answers = await Promise.all(wordsApart(words).map(async (word) => ({ words: word, items: await look(word).catch((): readonly FoundArticle[] => []) })));
  const listed = new Set<string>();
  return answers
    .map(({ words: word, items }) => {
      const own = items.filter(({ id }) => !listed.has(id)).slice(0, MOST_ARTICLES);
      for (const { id } of own) listed.add(id);
      return { words: word, items: own };
    })
    .filter(({ items }) => items.length > 0);
}

/** Tasu looking for it, beside what `head` says. */
export const renderNothingHead = (host: AcademyHost, head: TemplateResult): TemplateResult => html`<div class="none-head">${renderTasu(host, 'searching')} ${head}</div>`;

export interface NothingFoundWays {
  readonly open: OpenRow;
  readonly seeTopic: HomeWays['seeTopic'];
  /** The page around has somewhere else to go. */
  readonly elsewhere: boolean;
}

/** Where to go on from there. Parts `results` for each word, `topics` and `elsewhere`, which has the slot of that name. */
export function renderNothingFound(host: AcademyHost, apart: readonly Found[], sections: Academy['sections'], { open, seeTopic, elsewhere }: NothingFoundWays): TemplateResult {
  return html`${apart.map(
      ({ words, items }, place) => html`<section class="home-part" aria-labelledby=${`apart-${place}`}>
        <h3 id=${`apart-${place}`}>${host.t('academy.oneWord', { word: words })}</h3>
        <div class="card titles" part="results">${renderTitles(host, items, open, renderExcerpt)}</div>
      </section>`,
    )}
    <div class="none-ways">
      ${renderTopics(host, sections, seeTopic, 'academy.byTopic')}
      ${elsewhere
        ? html`<section class="home-part elsewhere" part="elsewhere" aria-labelledby="elsewhere-title">
            <h3 id="elsewhere-title">${host.t('academy.elsewhere')}</h3>
            <div class="elsewhere-ways">
              <p>${host.t('academy.elsewhereText')}</p>
              <slot name=${ELSEWHERE}></slot>
            </div>
          </section>`
        : nothing}
    </div>`;
}
