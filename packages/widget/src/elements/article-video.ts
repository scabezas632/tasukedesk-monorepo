import { ArticleVideoPlayer } from '@tasuke/sdk';
import type { ArticleVideoPlayerOptions } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { classMap } from 'lit/directives/class-map.js';
import { ref } from 'lit/directives/ref.js';
import { errorKeyOf } from '../api/error-copy.js';
import { formatClock } from '../format/clock.js';
import type { MessageKey } from '../i18n/messages.js';
import { play } from './icons.js';
import type { TasukeElement } from './tasuke-element.js';
import { pressVideoKey, renderVideoControls, renderVideoMenu, videoControlsStyles } from './video-controls.js';

/** The video of the open article (ADR-0179): its player, and what gives it the `<video>` it is drawn in and what holds it with its controls, or says that there are none any more. */
export interface PlayableVideo {
  readonly player: ArticleVideoPlayer;
  readonly attach: (element: Element | undefined) => void;
  readonly hold: (box: Element | undefined) => void;
  /** What is said now, where its lines are written: it is kept in sight in their list, unless the customer took the list elsewhere. */
  readonly follow: (line: Element | undefined) => void;
}

/** Whether a line shows whole in its list. */
const isInSight = (line: HTMLElement, list: HTMLElement): boolean => line.offsetTop >= list.scrollTop && line.offsetTop + line.offsetHeight <= list.scrollTop + list.clientHeight;

/** Making it requests nothing: the video is asked for when the customer presses it. */
export function playableVideo(options: ArticleVideoPlayerOptions): PlayableVideo {
  const player = new ArticleVideoPlayer(options);
  let sized: ResizeObserver | undefined;
  let last: HTMLElement | undefined;
  return {
    player,
    follow: (element) => {
      if (element === undefined) return;
      const [line, list] = [element as HTMLElement, element.parentElement as HTMLElement];
      // Out of the page nobody can have taken it elsewhere: it is followed again as soon as it is back.
      if (list.clientHeight === 0) {
        last = undefined;
        return;
      }
      if ((last?.parentElement !== list || isInSight(last, list)) && !isInSight(line, list)) list.scrollTop = line.offsetTop - list.clientHeight / 4;
      last = line;
    },
    hold: (box) => player.controls.attach(box),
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
  /* Between what the article is about and its words (ADR-0181), from edge to edge of its sheet (--_sheet is the padding of that sheet). */
  .article-video {
    margin-inline: calc(-1 * var(--_sheet, var(--_space-4)));
  }
  /* The same place for the cover and the video, so nothing under them moves. One filmed upright is centred on the sunken fill, and none is taller than a panel shows. */
  .video-frame {
    aspect-ratio: 16 / 9;
    width: 100%;
    max-block-size: 30rem;
    overflow: hidden;
    background: var(--_sunken);
  }
  .video-frame :is(img, video) {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .video-frame video:focus-visible {
    outline: none; /* drawn over the picture by its controls */
  }
  .video-button {
    position: relative;
    display: block;
    width: 100%;
    height: 100%;
    padding: 0;
    border: 0;
    border-radius: inherit;
    background: none;
    cursor: pointer;
  }
  .video-button:focus-visible {
    outline-offset: -3px;
  }
  .video-button[aria-busy='true'] {
    cursor: progress;
  }
  .video-mark {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    width: 4rem;
    height: 4rem;
    margin: auto;
    border: 3px solid var(--_card);
    border-radius: 50%;
    background: var(--_accent);
    color: var(--_accent-ink);
    transition: scale 150ms var(--_ease);
  }
  .video-mark svg {
    width: 2rem;
    height: 2rem;
  }
  .video-button:hover .video-mark {
    scale: 1.06;
  }
  .video-button[aria-busy='true'] .video-mark {
    opacity: 0.6;
  }
  @media (prefers-reduced-motion: reduce) {
    .video-mark {
      transition: none;
    }
  }
  .video-about {
    position: absolute;
    inset-block-end: var(--_space-3);
    inset-inline-end: var(--_space-3);
    max-width: calc(100% - 2 * var(--_space-3));
    padding: 0.125rem var(--_space-2);
    border-radius: var(--_radius-sm);
    background: var(--_ink);
    color: var(--_card);
    font-size: 0.875rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  .article-video .field-error {
    padding: var(--_space-2) var(--_sheet, var(--_space-4));
    border-block-end: 1px solid var(--_line);
  }
  ${videoControlsStyles}
`;

/** What is known of the video before it is asked for. */
export interface VideoAbout {
  /** The title of the article: the video has none of its own (ADR-0179 §1). */
  readonly title: string;
  readonly duration: number;
  /** The address of its cover, once it arrived. */
  readonly cover: string | undefined;
}

/** What is drawn beside the video, and the button of its bar that gives the video that place. */
export interface BesideVideo {
  readonly content: TemplateResult;
  readonly key: TemplateResult;
  /** The video has the place of both. */
  readonly expanded: boolean;
}

/** The video of the open article. Parts `article-video`, `article-video-play`, `article-video-error`, `article-video-player`, `article-video-audio-error`, `article-video-subtitles-error` and those of its controls (`video-controls.ts`). */
export function renderArticleVideo(element: TasukeElement, video: PlayableVideo, about: VideoAbout, besideOf?: (video: PlayableVideo) => BesideVideo | undefined): TemplateResult {
  const { player } = video;
  const beside = besideOf?.(video);
  return html`<div class="article-video" part="article-video">
    <div class=${classMap({ 'video-stage': true, expanded: beside?.expanded === true })}>
      <div>${player.state === 'READY' ? renderPlayer(element, about, player, video, beside?.key) : renderButton(element, about, player)}</div>
      ${beside?.content ?? nothing}
    </div>
  </div>`;
}

/** Its cover and how long it is, until the customer asks for it; and why it did not load, with the same button to try again. */
function renderButton(element: TasukeElement, { duration, cover }: VideoAbout, player: ArticleVideoPlayer): TemplateResult {
  const [loading, failed] = [player.state === 'LOADING', player.state === 'FAILED'];
  const reason = errorKeyOf(player.failure);
  return html`<div class="video-frame">
      <button type="button" class="video-button" part="article-video-play" lang=${element.language} aria-busy=${loading ? 'true' : nothing} @click=${(event: Event) => void watch(element, player, event.currentTarget as HTMLElement)}>
        ${cover === undefined ? nothing : html`<img src=${cover} alt="" />`}<span class="video-mark">${play('')}</span>
        ${loading || failed ? nothing : html`<span class="visually-hidden">${element.t('attachments.play')}</span>`}
        <span class="video-about">${loading ? element.t('common.loading') : failed ? element.t('common.retry') : formatClock(duration)}</span>
      </button>
    </div>
    ${failed ? html`<p class="field-error" part="article-video-error" role="alert" lang=${element.language}>${element.t(reason === 'errors.UNKNOWN' ? 'articles.videoFailed' : reason)}</p>` : nothing}`;
}

/** The picture with its controls over it (ADR-0179 §6), and what could not be changed under it. */
function renderPlayer(element: TasukeElement, { title, cover }: VideoAbout, player: ArticleVideoPlayer, { attach, hold }: PlayableVideo, more: TemplateResult | undefined): TemplateResult {
  const { controls } = player;
  const failed = (part: string, message: MessageKey) => html`<p class="field-error" part=${part} role="alert" lang=${element.language}>${element.t(message)}</p>`;
  return html`<div class=${classMap({ 'video-box': true, seen: controls.shown, full: controls.full })} ${ref(hold)} @keydown=${(event: KeyboardEvent) => pressVideoKey(element, player, event)}>
      <div
        class="video-frame"
        @pointerdown=${({ pointerType }: PointerEvent) => controls.moved(pointerType)}
        @pointermove=${({ pointerType }: PointerEvent) => controls.moved(pointerType)}
        @pointerleave=${({ pointerType }: PointerEvent) => controls.left(pointerType)}
      >
        <video part="article-video-player" playsinline tabindex="0" poster=${cover ?? nothing} aria-label=${title} @click=${() => controls.pressed()} ${ref(attach)}></video>
        ${renderVideoControls(element, player, more)}
      </div>
      ${renderVideoMenu(element, player)}
    </div>
    ${player.audioFailure === undefined ? nothing : failed('article-video-audio-error', 'articles.audioFailed')}
    ${player.captions.failure === undefined ? nothing : failed('article-video-subtitles-error', 'articles.subtitlesFailed')}`;
}

/** The button goes when the video comes: the focus it had, or would have (Safari gives none to a button that is clicked), goes to the video, unless the customer took it elsewhere. */
async function watch(element: TasukeElement, player: ArticleVideoPlayer, button: HTMLElement): Promise<void> {
  const place = button.closest('.article-video');
  await player.start();
  if (player.state !== 'READY') return;
  const held = element.shadowRoot?.activeElement === button || document.activeElement === document.body;
  await element.updateComplete;
  if (held) place?.querySelector('video')?.focus();
}
