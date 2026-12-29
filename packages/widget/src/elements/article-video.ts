import { ARTICLE_LANGUAGES, ArticleVideoPlayer, articleVideoLabel } from '@tasuke/sdk';
import type { ArticleLanguage, ArticleVideoChoice, ArticleVideoPlayerOptions, OfferedCaptions } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { errorKeyOf } from '../api/error-copy.js';
import { formatClock } from '../format/clock.js';
import { play } from './icons.js';
import type { TasukeElement } from './tasuke-element.js';

/** The video of the open article (ADR-0179 §2): its player, and what gives it the `<video>` it is drawn in, or says that there is none any more. */
export interface PlayableVideo {
  readonly player: ArticleVideoPlayer;
  readonly attach: (element: Element | undefined) => void;
}

/** Making it requests nothing: the video is asked for when the customer presses it. */
export function playableVideo(options: ArticleVideoPlayerOptions): PlayableVideo {
  const player = new ArticleVideoPlayer(options);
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
  /*
   * Over the article, from edge to edge of its sheet (--_sheet is the padding of that sheet). It comes after the title in the page, so that whoever opens the article is told of it: only what is
   * drawn is moved.
   */
  .article-video {
    order: -1;
    margin: calc(-1 * var(--_sheet, var(--_space-4))) calc(-1 * var(--_sheet, var(--_space-4))) var(--_space-2);
  }
  /* The same place for the cover and the video, so nothing under them moves. One filmed upright is centred on the sunken fill, and none is taller than a panel shows. */
  .video-frame {
    aspect-ratio: 16 / 9;
    width: 100%;
    max-block-size: 30rem;
    overflow: hidden;
    border-radius: calc(var(--_radius-card) - 1px) calc(var(--_radius-card) - 1px) 0 0;
    background: var(--_sunken);
  }
  .video-frame :is(img, video) {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  .video-frame video:focus-visible {
    outline-offset: -3px;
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
  .video-foot,
  .article-video > .field-error {
    padding: var(--_space-2) var(--_sheet, var(--_space-4));
    border-block-end: 1px solid var(--_line);
  }
  .video-foot {
    display: flex;
    flex-wrap: wrap;
    gap: var(--_space-2) var(--_space-5);
  }
  .video-foot > .field-error {
    order: 1;
    flex-basis: 100%;
  }
  /* The name goes over the choice when the text is large. */
  .video-choice {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-1) var(--_space-2);
    max-width: 100%;
    font-size: 0.8125rem;
    font-weight: 700;
  }
  .video-choice select {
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
  /* On a phone the names and the choices line up, and the lines are as large as the rest of the small text: the browser would write them by the height of the video. No larger than two of them fit over its controls. */
  @container (width < 30em) {
    .video-choice {
      flex: 1 1 100%;
      flex-wrap: nowrap;
    }
    .video-choice > span {
      flex: 0 0 4.5rem;
    }
    .video-choice select {
      flex: 1 1 0;
      min-width: 0;
    }
    .video-frame video:not(:fullscreen)::cue {
      font-size: min(0.8125rem, 6cqi);
    }
  }
  /* With large text there: the name over its choice. */
  @container (width < 15em) {
    .video-choice {
      flex-wrap: wrap;
    }
    .video-choice select {
      flex-basis: 100%;
    }
  }
`;

/** What is known of the video before it is asked for. */
export interface VideoAbout {
  /** The title of the article: the video has none of its own (ADR-0179 §1). */
  readonly title: string;
  readonly duration: number;
  /** The address of its cover, once it arrived. */
  readonly cover: string | undefined;
  /** The subtitles it may be watched with. */
  readonly captions: readonly OfferedCaptions[];
}

/** The video of the open article. Parts `article-video`, `article-video-play`, `article-video-error`, `article-video-player`, `article-video-audio`, `article-video-audio-error`, `article-video-subtitles`, `article-video-subtitles-error`, `article-video-quality`. */
export function renderArticleVideo(element: TasukeElement, { player, attach }: PlayableVideo, about: VideoAbout): TemplateResult {
  return html`<div class="article-video" part="article-video">${player.state === 'READY' ? renderPlayer(element, about, player, attach) : renderButton(element, about, player)}</div>`;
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

/** Under it, only what there is to choose (ADR-0179 §6). */
function renderPlayer(element: TasukeElement, { title, cover, captions }: VideoAbout, player: ArticleVideoPlayer, attach: PlayableVideo['attach']): TemplateResult {
  const choices = [
    player.audios.length < 2 ? undefined : renderAudio(element, player),
    captions.length === 0 ? undefined : renderSubtitles(element, captions, player),
    player.versions.length < 2 ? undefined : renderQuality(element, player),
  ].filter((choice) => choice !== undefined);
  return html`<div class="video-frame"><video part="article-video-player" controls playsinline tabindex="0" poster=${cover ?? nothing} aria-label=${title} ${ref(attach)}></video></div>
    ${choices.length === 0 ? nothing : html`<div class="video-foot" lang=${element.language}>${choices}</div>`}`;
}

/** Each language by its own name: who looks for «English» reads it. */
const nameOf = (language: ArticleLanguage): string => ARTICLE_LANGUAGES.find((one) => one.language === language)?.name ?? language;

function renderAudio(element: TasukeElement, player: ArticleVideoPlayer): TemplateResult {
  return html`<label class="video-choice"
      ><span>${element.t('articles.audio')}</span>
      <select part="article-video-audio" @change=${(event: Event) => player.chooseAudio((event.target as HTMLSelectElement).value as ArticleLanguage)}>
        ${player.audios.map((language) => html`<option value=${language} lang=${language} .selected=${player.audio === language}>${nameOf(language)}</option>`)}
      </select></label
    >${player.audioFailure === undefined ? nothing : html`<p class="field-error" part="article-video-audio-error" role="alert">${element.t('articles.audioFailed')}</p>`}`;
}

function renderSubtitles(element: TasukeElement, offered: readonly OfferedCaptions[], { captions }: ArticleVideoPlayer): TemplateResult {
  const languages = ARTICLE_LANGUAGES.map(({ language }) => language).filter((language) => offered.some((one) => one.language === language));
  return html`<label class="video-choice"
      ><span>${element.t('articles.subtitles')}</span>
      <select part="article-video-subtitles" @change=${(event: Event) => captions.choose(((event.target as HTMLSelectElement).value || undefined) as ArticleLanguage | undefined)}>
        <option value="" .selected=${captions.language === undefined}>${element.t('articles.noSubtitles')}</option>
        ${languages.map((language) => html`<option value=${language} lang=${language} .selected=${captions.language === language}>${nameOf(language)}</option>`)}
      </select></label
    >${captions.failure === undefined ? nothing : html`<p class="field-error" part="article-video-subtitles-error" role="alert">${element.t('articles.subtitlesFailed')}</p>`}`;
}

function renderQuality(element: TasukeElement, player: ArticleVideoPlayer): TemplateResult {
  const { playing, versions, choice } = player;
  return html`<label class="video-choice"
    ><span>${element.t('articles.quality')}</span>
    <select part="article-video-quality" @change=${(event: Event) => player.choose((event.target as HTMLSelectElement).value as ArticleVideoChoice)}>
      <option value="AUTO" ?selected=${choice === 'AUTO'}>
        ${choice === 'AUTO' && playing !== undefined ? element.t('articles.automaticNow', { quality: articleVideoLabel(playing) }) : element.t('articles.automatic')}
      </option>
      ${versions.map((version) => html`<option value=${version.quality} ?selected=${choice === version.quality}>${articleVideoLabel(version)}</option>`)}
    </select></label
  >`;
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
