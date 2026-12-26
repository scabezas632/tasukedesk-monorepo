import { ARTICLE_LANGUAGES } from '@tasuke/sdk';
import { css, html, nothing, svg } from 'lit';
import type { TemplateResult } from 'lit';
import type { ArticleReader, OpenArticle } from './article-reader.js';
import { check, down } from './icons.js';
import type { TasukeElement } from './tasuke-element.js';

export const languageStyles = css`
  /* A thin edge keeps the white of a flag apart from a light card. Its size holds wherever other icons have their own. */
  svg.flag.flag {
    flex: none;
    width: 1.25rem;
    height: 0.875rem;
    border-radius: 2px;
    box-shadow: 0 0 0 1px var(--_line);
  }
  .language-mark,
  .article-mark.language-mark {
    display: inline-flex;
    align-items: center;
    gap: var(--_space-2);
    justify-self: start;
    color: var(--_ink);
    font-size: 0.8125rem;
    font-weight: 600;
  }
  /* The list opens under the button, as wide as it, and covers what follows. */
  .article-languages {
    position: relative;
    justify-self: start;
    width: min(100%, 14rem);
  }
  .article-languages:focus {
    outline: none;
  }
  .language-current,
  .article-language {
    display: flex;
    align-items: center;
    gap: var(--_space-2);
    width: 100%;
    min-height: var(--_tap);
    padding: var(--_space-2) var(--_space-3);
    color: var(--_ink);
    font-size: 0.9375rem;
    font-weight: 600;
    text-align: start;
    cursor: pointer;
  }
  .language-current {
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
    background: var(--_card);
  }
  .article-language {
    border: 0;
    background: transparent;
  }
  :is(.language-current, .article-language):hover {
    background: var(--_hover);
  }
  .article-language[aria-pressed='true'] {
    background: var(--_status-tint);
    font-weight: 700;
  }
  .language-name {
    flex: 1;
  }
  :is(.language-current, .article-language) svg:not(.flag) {
    flex: none;
    width: 1.125rem;
    height: 1.125rem;
  }
  .language-list {
    position: absolute;
    z-index: 2;
    inset: calc(100% + var(--_space-1)) 0 auto;
    max-height: 17rem;
    overflow-y: auto;
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
    background: var(--_card);
    box-shadow: var(--_elevation-raised);
  }
  .language-list[hidden] {
    display: none;
  }
  .article-language:focus-visible {
    outline-offset: -3px;
  }
`;

/** The flag of a language (ADR-0172 §3): decoration, always beside its name. */
export function renderFlag(language: string): TemplateResult | typeof nothing {
  const look = ARTICLE_LANGUAGES.find((one) => one.language === language);
  if (look === undefined) return nothing;
  return html`<svg class="flag" viewBox="0 0 20 14" aria-hidden="true">${look.flag.map(({ x, y, width, height, fill }) => svg`<rect x=${x} y=${y} width=${width} height=${height} fill=${fill} />`)}</svg>`;
}

const optionsOf = (box: Element): HTMLElement[] => [...box.querySelectorAll<HTMLElement>('.article-language')];
const currentOf = (box: Element): HTMLElement | null => box.querySelector('.language-current');

/** Escape folds the list and nothing around it, as the panel of the launcher; the arrows go through the languages. */
function onKey(event: KeyboardEvent, reader: ArticleReader): void {
  if (!reader.choosing) return;
  const box = event.currentTarget as Element;
  const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (step === undefined && event.key !== 'Escape') return;
  event.preventDefault();
  event.stopPropagation();
  if (step === undefined) {
    currentOf(box)?.focus();
    return reader.offerLanguages(false);
  }
  const options = optionsOf(box);
  options[Math.min(Math.max(options.indexOf(event.target as HTMLElement) + step, 0), options.length - 1)]?.focus();
}

/**
 * The versions of the open article (ADR-0172 §3): one control that says the language on screen and opens the list of all, each with its flag and its own name, so it is the same with two
 * as with ten. Parts `article-languages`, `article-language-current`, `article-language-list`, `article-language` and `article-language-error`.
 */
export function renderLanguageSelector(element: TasukeElement, reader: ArticleReader, shown: string | undefined, languages: NonNullable<OpenArticle['languages']>): TemplateResult {
  const { choosing, switching, languageError } = reader;
  const offered = ARTICLE_LANGUAGES.filter(({ language }) => languages.includes(language));
  const toggle = async (event: Event): Promise<void> => {
    const box = (event.currentTarget as Element).parentElement;
    reader.offerLanguages(!choosing);
    await element.updateComplete;
    if (reader.choosing) box?.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus();
  };
  const leave = (event: FocusEvent): void => {
    if (!(event.currentTarget as Element).contains(event.relatedTarget as Node | null)) reader.offerLanguages(false);
  };
  /* A box that takes the focus of a press on it: Safari gives none to a button, and the list would fold before it was chosen from. */
  return html`<div
      class="article-languages"
      part="article-languages"
      tabindex="-1"
      lang=${element.language}
      aria-busy=${switching === undefined ? nothing : 'true'}
      @keydown=${(event: KeyboardEvent) => onKey(event, reader)}
      @focusout=${leave}
    >
      <button type="button" class="language-current" part="article-language-current" aria-expanded=${choosing ? 'true' : 'false'} aria-controls="article-language-list" @click=${toggle}>
        <span class="visually-hidden">${element.t('articles.languages')}: </span>${offered.filter(({ language }) => language === shown).map(({ language, name }) => html`${renderFlag(language)}<span class="language-name" lang=${language}>${name}</span>`)}${down('')}
      </button>
      <div class="language-list" id="article-language-list" part="article-language-list" role="group" aria-label=${element.t('articles.languages')} ?hidden=${!choosing}>
        ${offered.map(
          ({ language, name }) =>
            html`<button
              type="button"
              class="article-language"
              part="article-language"
              lang=${language}
              aria-pressed=${language === shown ? 'true' : 'false'}
              @click=${(event: Event) => {
                currentOf((event.currentTarget as Element).closest('.article-languages') as Element)?.focus();
                reader.choose(language);
              }}
            >
              ${renderFlag(language)}<span class="language-name">${name}</span>${language === shown ? check('') : nothing}
            </button>`,
        )}
      </div>
    </div>
    ${languageError === undefined ? nothing : html`<p class="field-error" part="article-language-error" role="alert" lang=${element.language}>${element.t(languageError)}</p>`}`;
}
