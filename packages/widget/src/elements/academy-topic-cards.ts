import type { Academy, AcademySectionSummary, NamedArticle } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { countOf, renderLanguage } from './academy-courses.js';
import type { AcademyHost } from './academy-courses.js';
import { chevron, film, page } from './icons.js';

/** The home of a portal by topic (ADR-0187): each with its first articles by name, one press away. */
export const topicCardStyles = css`
  .topic-names {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .topic-names > li {
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .topic-names h4 {
    margin: 0;
    padding: var(--_space-3) var(--_space-4);
    background: var(--_hover);
    font-family: var(--_font-heading);
    font-size: 1.0625rem;
    font-weight: 700;
    line-height: 1.35;
    overflow-wrap: anywhere;
  }
  .topic-names ul {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .topic-names button {
    display: flex;
    align-items: center;
    gap: var(--_space-2) var(--_space-3);
    width: 100%;
    min-height: 3.25rem;
    padding: var(--_space-2) var(--_space-4);
    border: 0;
    border-block-start: 1px solid var(--_line);
    background: none;
    color: var(--_accent);
    font-weight: 600;
    line-height: 1.35;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .topic-names button > svg {
    flex: none;
  }
  .topic-names button:hover {
    background: var(--_hover);
  }
  /* Inside the row: the rows touch each other and the edge of the card. */
  .topic-names button:focus-visible {
    outline-offset: -3px;
    border-radius: var(--_radius-sm);
  }
  .topic-names .language-mark {
    flex: none;
    margin-inline-start: auto;
    font-weight: 400;
  }
  .topic-names .topic-all {
    justify-content: space-between;
    color: var(--_ink);
    font-weight: 700;
  }
  @container page (width >= 34em) {
    .topic-names {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .topic-names > li {
      padding: var(--_space-3) var(--_space-2);
    }
    .topic-names h4 {
      padding: var(--_space-1) var(--_space-3);
      background: none;
      font-size: 1.125rem;
    }
    .topic-names button {
      min-height: var(--_tap);
      padding-inline: var(--_space-3);
      border: 0;
      border-radius: var(--_radius-control);
    }
    .topic-names button:is(:hover, :focus-visible) > .topic-article-title {
      text-decoration: underline;
      text-underline-offset: 0.2em;
    }
    .topic-names .topic-all {
      justify-content: start;
      text-decoration: underline;
      text-underline-offset: 0.25em;
    }
    .topic-names .topic-all > svg {
      display: none;
    }
  }
  .cover-page h3[tabindex]:focus {
    outline: none;
  }
`;

export interface TopicCardWays {
  readonly open: (article: NamedArticle, origin: Element) => void;
  readonly seeTopic: (topic: AcademySectionSummary) => void;
}

/** The id of its title, which «Ver los temas» of a search leads to. */
export const TOPICS_TITLE = 'topics-title';

const renderNamed = (host: AcademyHost, article: NamedArticle, open: TopicCardWays['open']): TemplateResult =>
  html`<li>
    <button type="button" part="topic-article" data-article=${article.id} @click=${(event: Event) => open(article, event.currentTarget as Element)}>
      ${(article.hasVideo ? film : page)('')}
      <span class="topic-article-title"><span class="visually-hidden">${host.t(article.hasVideo ? 'academy.video' : 'academy.reading')}:</span> <span lang=${article.language}>${article.title}</span></span>
      ${renderLanguage(host, article.language)}
    </button>
  </li>`;

/** What there is by topic, with the way to all of one that has more than it names. An API before this one names none. Parts `topics`, `topic-article` and `topic-button`. */
export const renderTopicCards = (host: AcademyHost, sections: Academy['sections'], { open, seeTopic }: TopicCardWays): TemplateResult | typeof nothing =>
  sections.length === 0
    ? nothing
    : html`<section class="home-part" aria-labelledby=${TOPICS_TITLE}>
        <h3 id=${TOPICS_TITLE} tabindex="-1">${host.t('academy.answersByTopic')}</h3>
        <ul class="topic-names" part="topics">
          ${sections.map((section, place) => {
            const { label, articleCount, first = [] } = section;
            const all = first.length === 0 ? countOf(host, articleCount) : host.t('academy.allOfTopic', { count: String(articleCount) });
            return html`<li class="card">
              <h4 id=${`topic-card-${place}`}>${label ?? host.t('academy.other')}</h4>
              <ul aria-labelledby=${`topic-card-${place}`}>
                ${first.map((article) => renderNamed(host, article, open))}
              </ul>
              ${articleCount > first.length
                ? html`<button type="button" class="topic-all" part="topic-button" data-section=${section.id} aria-describedby=${`topic-card-${place}`} @click=${() => seeTopic(section)}>${all}${chevron('')}</button>`
                : nothing}
            </li>`;
          })}
        </ul>
      </section>`;
