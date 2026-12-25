import { ArticleVideoPlayer, articleVideoLabel } from '@tasuke/sdk';
import type { ArticleVideo, ArticleVideoChoice } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { errorKeyOf } from '../api/error-copy.js';
import { formatClock } from '../format/clock.js';
import { play } from './icons.js';
import type { TasukeElement } from './tasuke-element.js';

/** A video in the open article (ADR-0170 §1): its player, and what gives it the `<video>` it is drawn in, or says that there is none any more. */
export interface ShownVideo {
  readonly player: ArticleVideoPlayer;
  readonly attach: (element: Element | undefined) => void;
}

/** Making it requests nothing: the video is asked for when the customer presses it. */
export function shownVideo(load: () => Promise<ArticleVideo>, changed: () => void): ShownVideo {
  const player = new ArticleVideoPlayer({ load, changed });
  let sized: ResizeObserver | undefined;
  return {
    player,
    attach: (element) => {
      const video = element as HTMLVideoElement | undefined;
      sized?.disconnect();
      sized = undefined;
      player.attach(video);
      if (video === undefined) return;
      // Hidden with what it is in, as when the launcher's panel closes, it would go on talking. One in a window of its own is there to be watched meanwhile.
      sized = new ResizeObserver(([box]) => {
        if (box?.contentRect.width === 0 && (video.getRootNode() as ShadowRoot).pictureInPictureElement !== video) video.pause();
      });
      sized.observe(video);
    },
  };
}

export const articleVideoStyles = css`
  .article-video {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-2);
  }
  .video-button {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    column-gap: var(--_space-3);
    width: 100%;
    padding: var(--_space-3);
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
    background: var(--_card);
    text-align: start;
    cursor: pointer;
    transition: background-color 150ms var(--_ease);
  }
  .video-button:hover {
    background: var(--_hover);
  }
  .video-button[aria-busy='true'] {
    cursor: progress;
  }
  .video-mark {
    display: grid;
    place-items: center;
    grid-row: 1 / span 2;
    width: var(--_tap);
    height: var(--_tap);
    border-radius: 50%;
    background: var(--_accent);
    color: var(--_accent-ink);
  }
  .video-title {
    font-weight: 700;
    overflow-wrap: anywhere;
  }
  .video-button .video-title {
    color: var(--_accent);
  }
  .video-about {
    color: var(--_muted);
    font-size: 0.8125rem;
  }
  /* As wide as the article, never taller than a panel shows: one filmed upright is centred on the sunken fill. */
  .video-player {
    display: block;
    width: 100%;
    height: auto;
    max-block-size: 30rem;
    border-radius: var(--_radius-sm);
    background: var(--_sunken);
  }
  .video-foot {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--_space-2) var(--_space-4);
  }
  /* The name goes over the choice when the text is large. */
  .video-quality {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-1) var(--_space-2);
    max-width: 100%;
    font-size: 0.8125rem;
    font-weight: 700;
  }
  .video-quality select {
    max-width: 100%;
    min-height: var(--_tap);
    padding: var(--_space-1) var(--_space-2);
    border: 1px solid var(--_edge);
    border-radius: var(--_radius-control);
    background: var(--_surface);
    color: var(--_ink);
    font-family: inherit;
    font-size: 1rem;
  }
`;

/** A video in the place the text gives it. Parts `article-video`, `article-video-play`, `article-video-error`, `article-video-player`, `article-video-quality`. */
export function renderArticleVideo(element: TasukeElement, title: string, { player, attach }: ShownVideo, duration: number | undefined): TemplateResult {
  return html`<div class="article-video" part="article-video">${player.state === 'READY' ? renderPlayer(element, title, player, attach) : renderButton(element, title, player, duration)}</div>`;
}

/** What it is about and how long it is, until the customer asks for it; and why it did not load, with the same button to try again. */
function renderButton(element: TasukeElement, title: string, player: ArticleVideoPlayer, duration: number | undefined): TemplateResult {
  const [loading, failed] = [player.state === 'LOADING', player.state === 'FAILED'];
  const action = loading ? element.t('common.loading') : failed ? element.t('common.retry') : [element.t('attachments.play'), ...(duration === undefined ? [] : [formatClock(duration)])].join(' · ');
  const reason = errorKeyOf(player.failure);
  return html`<button type="button" class="video-button" part="article-video-play" aria-busy=${loading ? 'true' : nothing} @click=${(event: Event) => void watch(element, player, event.currentTarget as HTMLElement)}>
      <span class="video-mark">${play('')}</span> <span class="video-title">${title}</span> <span class="video-about" lang=${element.language}>${action}</span>
    </button>
    ${failed ? html`<p class="field-error" part="article-video-error" role="alert" lang=${element.language}>${element.t(reason === 'errors.UNKNOWN' ? 'articles.videoFailed' : reason)}</p>` : nothing}`;
}

function renderPlayer(element: TasukeElement, title: string, player: ArticleVideoPlayer, attach: ShownVideo['attach']): TemplateResult {
  const { playing, versions, choice } = player;
  return html`<video class="video-player" part="article-video-player" controls playsinline tabindex="0" width=${playing?.width ?? nothing} height=${playing?.height ?? nothing} aria-label=${title} ${ref(attach)}></video>
    <div class="video-foot">
      <span class="video-title">${title}</span>
      ${versions.length < 2
        ? nothing
        : html`<label class="video-quality" lang=${element.language}
            ><span>${element.t('articles.quality')}</span>
            <select part="article-video-quality" @change=${(event: Event) => player.choose((event.target as HTMLSelectElement).value as ArticleVideoChoice)}>
              <option value="AUTO" ?selected=${choice === 'AUTO'}>
                ${choice === 'AUTO' && playing !== undefined ? element.t('articles.automaticNow', { quality: articleVideoLabel(playing) }) : element.t('articles.automatic')}
              </option>
              ${versions.map((version) => html`<option value=${version.quality} ?selected=${choice === version.quality}>${articleVideoLabel(version)}</option>`)}
            </select></label
          >`}
    </div>`;
}

/** The button goes when the video comes: the focus it had, or would have (Safari gives none to a button that is clicked), goes to the video, unless the customer took it elsewhere. */
async function watch(element: TasukeElement, player: ArticleVideoPlayer, button: HTMLElement): Promise<void> {
  const place = button.parentElement;
  await player.start();
  if (player.state !== 'READY') return;
  const held = element.shadowRoot?.activeElement === button || document.activeElement === document.body;
  await element.updateComplete;
  if (held) place?.querySelector('video')?.focus();
}
