import type { ArticleScreen } from '@tasuke/sdk';
import { css, html } from 'lit';
import type { TemplateResult } from 'lit';
import type { AcademyHost } from './academy-courses.js';
import { WIDE } from './academy-menu.js';
import { outside } from './icons.js';

/** ADR-0189, «Hazlo ahora»: the way from an article of a portal to the screen of the product that it explains. */
export const screenStyles = css`
  .screen {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    justify-items: start;
    gap: var(--_space-2);
    margin-block-start: var(--_space-4);
    padding: var(--_space-5);
    border-radius: var(--_radius-card);
    background: var(--_status-tint);
    overflow-wrap: anywhere;
  }
  .screen h3 {
    font-size: 1.25rem;
    letter-spacing: -0.015em;
  }
  .screen .secondary {
    margin-block-start: var(--_space-2);
    text-decoration: none;
  }
  .screen .secondary svg {
    flex: none;
    width: 1.25rem;
    height: 1.25rem;
  }
  @container ${WIDE} {
    /* Beside the words under a video, which leave the room; under those that have the course beside them. */
    .cover-page .with-video article.card:has(> .screen) {
      grid-template-columns: minmax(0, 1fr) minmax(0, 24rem);
      column-gap: 4rem;
      align-items: start;
    }
    .cover-page .with-video article.card:has(> .screen) > :not(.article-body, .screen) {
      grid-column: 1 / -1;
    }
    .cover-page .with-video .screen {
      margin-block-start: 0;
    }
  }
`;

/** What the customer can do now, and the way there, which leaves what they read open. Parts `screen` and `screen-link`. */
export const renderScreen = (host: AcademyHost, { name, url }: ArticleScreen): TemplateResult =>
  html`<section class="screen" part="screen" lang=${host.language} aria-labelledby="screen-title">
    <h3 id="screen-title">${host.t('academy.doItNow')}</h3>
    <p>${host.t('academy.doItNowText', { screen: name })}</p>
    <a class="secondary" part="screen-link" href=${url} target="_blank" rel="noopener noreferrer"
      >${host.t('academy.openScreen', { screen: name })} <span class="visually-hidden">${host.t('academy.inAnotherTab')}</span>${outside('')}</a
    >
  </section>`;
