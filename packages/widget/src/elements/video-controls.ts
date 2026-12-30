import { ARTICLE_LANGUAGES, articleVideoLabel } from '@tasuke/sdk';
import type { ArticleVideoPlayer, VideoKeyPlace, VideoMenu, VideoOption } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import { styleMap } from 'lit/directives/style-map.js';
import { formatClock } from '../format/clock.js';
import { back, chevron, check, fullScreen, gear, leaveFullScreen, muted, pause, play, subtitles, volume } from './icons.js';
import type { TasukeElement } from './tasuke-element.js';

/**
 * The controls of the video of an article (ADR-0179 §6), over its picture: what they do is of the SDK (`ArticleVideoPlayer` and its `controls`), and here they are only drawn. Their colours are the
 * same in every theme, for they lie on a picture that may be of any.
 */
export const videoControlsStyles = css`
  /* What fills the screen: the picture and, over it or under it, the menu. */
  .video-box {
    /* As large as a finger needs; they grow with the text while the five of them fit. */
    --_key: max(44px, min(var(--_tap), 12cqi));
    container-type: inline-size;
    position: relative;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    color: var(--_on-film);
  }
  .video-box > .video-frame {
    position: relative;
    grid-area: 1 / 1;
  }
  .video-box.full {
    grid-template-rows: minmax(0, 1fr);
    block-size: 100%;
    background: var(--_film);
  }
  .video-box.full > .video-frame {
    aspect-ratio: auto;
    max-block-size: none;
    block-size: 100%;
    border-radius: 0;
    background: none;
  }
  .video-box:not(.seen) > .video-frame {
    cursor: none;
  }
  /* Two lines, light and dark: one of them is seen over any picture. */
  .video-frame:has(video:focus-visible)::after {
    content: '';
    position: absolute;
    inset: 0;
    border-radius: inherit;
    box-shadow:
      inset 0 0 0 3px var(--_on-film),
      inset 0 0 0 5px var(--_film);
    pointer-events: none;
  }
  .video-box :is(button, input):focus-visible {
    outline-color: var(--_on-film);
    outline-offset: -3px;
  }

  .video-bar {
    position: absolute;
    inset-inline: 0;
    inset-block-end: 0;
    display: grid;
    padding: 20px var(--_space-2) 4px;
    background: linear-gradient(to top, color-mix(in srgb, var(--_film) 88%, transparent), color-mix(in srgb, var(--_film) 66%, transparent) calc(100% - 40px), transparent);
    forced-color-adjust: none;
    transition: opacity 150ms var(--_ease);
  }
  /* Not taken out of the page: the keyboard and a screen reader still get to them, and then they are seen. */
  .video-box:not(.seen) .video-bar {
    opacity: 0;
    pointer-events: none;
  }
  @media (prefers-reduced-motion: reduce) {
    .video-bar {
      transition: none;
    }
  }
  .video-row {
    display: flex;
    align-items: center;
    min-width: 0;
  }
  .video-key {
    position: relative;
    flex: none;
    display: grid;
    place-items: center;
    width: var(--_key);
    height: var(--_key);
    padding: 0;
    border: 0;
    border-radius: var(--_radius-sm);
    background: none;
    color: inherit;
    cursor: pointer;
  }
  @media (hover: hover) {
    :is(.video-key, .video-item):hover {
      background: color-mix(in srgb, var(--_on-film) 16%, transparent);
    }
  }
  .video-key svg {
    width: 55%;
    height: 55%;
  }
  .video-key[aria-pressed='true']::after {
    content: '';
    position: absolute;
    inset-inline: 22%;
    inset-block-end: 12%;
    height: 3px;
    border-radius: 2px;
    background: currentColor;
  }
  .video-clock {
    padding-inline: var(--_space-2);
    margin-inline-end: auto;
    font-size: 0.8125rem;
    font-weight: 600;
    white-space: nowrap;
  }

  /* A thin line that is taken from well over and under it. The one of the time is 14px over the buttons: what else lies over the picture leaves it room. */
  .video-time,
  .video-volume {
    --_dot: 14px;
    appearance: none;
    height: 44px;
    margin: 0;
    background: linear-gradient(to right, var(--_on-film) var(--_upto), color-mix(in srgb, var(--_on-film) 38%, transparent) var(--_upto)) center / calc(100% - 4px) 4px no-repeat;
    --_upto: calc(var(--_dot) / 2 + (100% - var(--_dot)) * var(--_at));
    border-radius: var(--_radius-sm);
    cursor: pointer;
  }
  .video-time {
    width: 100%;
    margin-block-end: -12px;
  }
  .video-volume {
    flex: 0 1 5rem;
    min-width: 0;
  }
  .video-time::-webkit-slider-thumb,
  .video-volume::-webkit-slider-thumb {
    appearance: none;
    width: var(--_dot);
    height: var(--_dot);
    border: 0;
    border-radius: 50%;
    background: var(--_on-film);
  }
  .video-time::-moz-range-thumb,
  .video-volume::-moz-range-thumb {
    width: var(--_dot);
    height: var(--_dot);
    border: 0;
    border-radius: 50%;
    background: var(--_on-film);
  }
  /* With a finger the sound is raised with the keys of the phone, and an iPhone leaves the page no other way. */
  @media (pointer: coarse) {
    .video-volume {
      display: none;
    }
  }

  .video-lines {
    position: absolute;
    inset-inline: 4%;
    inset-block-end: 5%;
    display: grid;
    justify-items: center;
    gap: 2px;
    /* About two lines fit over the controls, whatever the size of the text. */
    font-size: min(max(0.875rem, 2.2cqi), 6cqi);
    line-height: 1.35;
    text-align: center;
    white-space: pre-line;
    overflow-wrap: anywhere;
    pointer-events: none;
  }
  .video-box.seen .video-lines {
    inset-block-end: calc(var(--_key) + 28px);
  }
  .video-lines span {
    padding: 0.05em 0.4em;
    border-radius: 3px;
    background: color-mix(in srgb, var(--_film) 82%, transparent);
  }
  /* Only when it takes long enough to be noticed. */
  .video-waiting {
    position: absolute;
    inset: 0;
    display: grid;
    place-content: center;
    pointer-events: none;
    animation: video-waiting 1ms 500ms both;
  }
  .video-waiting span {
    padding: var(--_space-1) var(--_space-3);
    border-radius: var(--_radius-sm);
    background: color-mix(in srgb, var(--_film) 82%, transparent);
    font-size: 0.875rem;
    font-weight: 600;
  }
  @keyframes video-waiting {
    from {
      opacity: 0;
    }
  }

  .video-menu {
    position: absolute;
    grid-area: 1 / 1 / 2 / 2;
    inset-inline-end: var(--_space-2);
    inset-block-end: calc(var(--_key) + 32px);
    min-width: min(17rem, 100% - 2 * var(--_space-2));
    max-width: calc(100% - 2 * var(--_space-2));
    max-block-size: calc(100% - var(--_key) - 40px);
    overflow: auto;
    overscroll-behavior: contain;
    padding: var(--_space-1);
    border-radius: var(--_radius-control);
    background: var(--_film);
    scrollbar-color: color-mix(in srgb, var(--_on-film) 50%, transparent) transparent;
  }
  .video-item {
    display: flex;
    align-items: center;
    gap: var(--_space-2);
    width: 100%;
    min-height: 44px;
    padding: var(--_space-1) var(--_space-2);
    border: 0;
    border-radius: var(--_radius-sm);
    background: none;
    color: inherit;
    font-size: 0.875rem;
    text-align: start;
    cursor: pointer;
  }
  .video-item svg {
    flex: none;
  }
  .video-item strong {
    font-weight: 600;
  }
  .video-item[role='menuitem'] > strong + span {
    margin-inline-start: auto;
    padding-inline-start: var(--_space-3);
    text-align: end;
  }
  /* The place of the mark of the one that is chosen. */
  .video-item[aria-checked='false'] {
    padding-inline-start: calc(2 * var(--_space-2) + 20px);
  }
  .video-item.to-menu {
    border-block-end: 1px solid color-mix(in srgb, var(--_on-film) 24%, transparent);
    border-radius: var(--_radius-sm) var(--_radius-sm) 0 0;
  }
  /* On a phone the picture has no room for it: it opens under it. */
  @container (width < 30em) {
    .video-box:not(.full) > .video-menu {
      position: static;
      grid-area: 2 / 1;
      min-width: 0;
      max-width: none;
      max-block-size: none;
      border-radius: 0;
    }
    .video-volume {
      display: none;
    }
  }
  /* The buttons have their place first, then the second it is at; how long it is was said before it began. With a finger one button is not there, for the phone has keys for the sound. */
  @container (width < 23em) {
    .video-length {
      display: none;
    }
  }
  @container (width < 19.5em) {
    .video-clock {
      visibility: hidden;
      width: 0;
      padding: 0;
    }
  }
  @media (pointer: coarse) {
    @container (width < 30em) {
      [part~='article-video-mute'] {
        display: none;
      }
    }
    @container (20em <= width < 23em) {
      .video-length {
        display: inline;
      }
    }
    @container (16.5em <= width < 19.5em) {
      .video-clock {
        visibility: visible;
        width: auto;
        padding-inline: var(--_space-2);
      }
    }
  }
`;

/** Each list of the gear, with the end of its part. */
const LISTS = {
  QUALITY: { part: 'article-video-quality', name: 'articles.quality' },
  SUBTITLES: { part: 'article-video-subtitles', name: 'articles.subtitles' },
  AUDIO: { part: 'article-video-audio', name: 'articles.audio' },
  SPEED: { part: 'article-video-speed', name: 'articles.speed' },
} as const;

/** What an option says. Each language by its own name: who looks for «English» reads it. */
function wordsOf(element: TasukeElement, option: VideoOption): string {
  switch (option.kind) {
    case 'AUTOMATIC':
      return option.playing === undefined ? element.t('articles.automatic') : element.t('articles.automaticNow', { quality: articleVideoLabel(option.playing) });
    case 'QUALITY':
      return articleVideoLabel(option.version);
    case 'NONE':
      return element.t('articles.noSubtitles');
    case 'LANGUAGE':
      return ARTICLE_LANGUAGES.find(({ language }) => language === option.language)?.name ?? option.language;
    case 'SPEED':
      return option.speed === 1 ? element.t('articles.normalSpeed') : `${option.speed.toLocaleString(element.language)}×`;
  }
}

const boxOf = (event: Event): HTMLElement => (event.currentTarget as HTMLElement).closest<HTMLElement>('.video-box') as HTMLElement;

/** A button of the bar. */
export const renderVideoKey = (part: string, label: string, icon: TemplateResult, press: (event: Event) => void): TemplateResult =>
  html`<button type="button" class="video-key" part=${part} aria-label=${label} title=${label} @click=${press}>${icon}</button>`;

/** What is over the picture: the bar, the subtitles over its shade, and that it waits. `more`: a button of whoever shows the video, before the one of the full screen. Parts `article-video-controls`, `-time`, `-toggle`, `-mute`, `-volume`, `-clock`, `-subtitles-toggle`, `-settings` and `-full-screen`. */
export function renderVideoControls(element: TasukeElement, player: ArticleVideoPlayer, more?: TemplateResult): TemplateResult {
  const { controls, captions, paused, length } = player;
  const time = Math.min(player.time, length);
  const [now, all] = [formatClock(Math.floor(time)), formatClock(Math.floor(length))];
  const loud = controls.muted ? 0 : controls.volume;
  return html`<div
      class="video-bar"
      part="article-video-controls"
      lang=${element.language}
      @focusin=${(event: Event) => controls.hold((event.target as Element).matches(':focus-visible'))}
      @focusout=${() => controls.hold(false)}
    >
      <input
        type="range"
        class="video-time"
        part="article-video-time"
        min="0"
        max=${length}
        step="0.1"
        style=${styleMap({ '--_at': String(length === 0 ? 0 : time / length) })}
        .value=${live(String(time))}
        aria-label=${element.t('articles.progress')}
        aria-valuetext=${element.t('articles.timeOf', { time: now, length: all })}
        @input=${(event: Event) => player.seek(Number((event.target as HTMLInputElement).value))}
      />
      <div class="video-row">
        ${renderVideoKey('article-video-toggle', element.t(paused ? 'articles.playVideo' : 'articles.pauseVideo'), paused ? play('') : pause(''), () => player.toggle())}
        ${renderVideoKey('article-video-mute', element.t(loud === 0 ? 'articles.unmute' : 'articles.mute'), loud === 0 ? muted('') : volume(''), () => controls.toggleMuted())}
        <input
          type="range"
          class="video-volume"
          part="article-video-volume"
          min="0"
          max="1"
          step="0.05"
          style=${styleMap({ '--_at': String(loud) })}
          .value=${live(String(loud))}
          aria-label=${element.t('articles.volume')}
          @input=${(event: Event) => controls.setVolume(Number((event.target as HTMLInputElement).value))}
        />
        <span class="video-clock" part="article-video-clock" aria-hidden="true">${now}<span class="video-length"> / ${all}</span></span>
        ${captions.languages.length > 0
          ? html`<button
              type="button"
              class="video-key"
              part="article-video-subtitles-toggle"
              aria-label=${element.t('articles.subtitles')}
              title=${element.t('articles.subtitles')}
              aria-pressed=${captions.language === undefined ? 'false' : 'true'}
              @click=${() => captions.toggle()}
            >
              ${subtitles('')}
            </button>`
          : nothing}
        <button
          type="button"
          class="video-key"
          part="article-video-settings"
          aria-label=${element.t('articles.settings')}
          title=${element.t('articles.settings')}
          aria-haspopup="menu"
          aria-expanded=${controls.menu === undefined ? 'false' : 'true'}
          @click=${(event: Event) => (controls.menu === undefined ? void go(element, player, boxOf(event), 'MAIN') : controls.close())}
        >
          ${gear('')}
        </button>
        ${more ?? nothing}
        ${controls.canFill
          ? renderVideoKey('article-video-full-screen', element.t(controls.full ? 'articles.leaveFullScreen' : 'articles.fullScreen'), controls.full ? leaveFullScreen('') : fullScreen(''), () => controls.toggleFull())
          : nothing}
      </div>
    </div>
    ${captions.lines.length === 0 ? nothing : html`<div class="video-lines" lang=${captions.language ?? nothing}>${captions.lines.map((line) => html`<span>${line}</span>`)}</div>`}
    ${player.waiting ? html`<div class="video-waiting" role="status" lang=${element.language}><span>${element.t('common.loading')}</span></div>` : nothing}`;
}

/** The menu of the gear, or one of its lists. Parts `article-video-menu`, `article-video-quality`, `article-video-subtitles`, `article-video-audio` and `article-video-speed`. */
export function renderVideoMenu(element: TasukeElement, player: ArticleVideoPlayer): TemplateResult | typeof nothing {
  const { menu } = player.controls;
  if (menu === undefined) return nothing;
  const open = player.choices.find((choice) => choice.menu === menu);
  const said = (option: VideoOption | undefined) => (option === undefined ? nothing : html`<span lang=${option.kind === 'LANGUAGE' ? option.language : nothing}>${wordsOf(element, option)}</span>`);
  return html`<div class="video-menu" part="article-video-menu" role="menu" lang=${element.language} aria-label=${element.t(open === undefined ? 'articles.settings' : LISTS[open.menu].name)}>
    ${open === undefined
      ? player.choices.map(
          ({ menu: list, options }) => html`<button type="button" class="video-item" part=${LISTS[list].part} role="menuitem" tabindex="-1" aria-haspopup="menu" data-menu=${list} @click=${(event: Event) => void go(element, player, boxOf(event), list)}>
            <strong>${element.t(LISTS[list].name)}</strong> ${said(options.find(({ chosen }) => chosen))}${chevron('')}
          </button>`,
        )
      : html`<button type="button" class="video-item to-menu" role="menuitem" tabindex="-1" @click=${(event: Event) => void go(element, player, boxOf(event), 'MAIN')}>
            ${back('')}<span class="visually-hidden">${element.t('launcher.back')}</span> <strong>${element.t(LISTS[open.menu].name)}</strong>
          </button>
          ${open.options.map(
            (option) =>
              html`<button type="button" class="video-item" role="menuitemradio" tabindex="-1" aria-checked=${option.chosen ? 'true' : 'false'} @click=${(event: Event) => (option.choose(), leave(player, boxOf(event)))}>
                ${option.chosen ? check('') : nothing}${said(option)}
              </button>`,
          )}`}
  </div>`;
}

/** Opens one of the menus with the focus on what is chosen in it; back in the first one, on the list the person comes from. */
async function go(element: TasukeElement, player: ArticleVideoPlayer, box: HTMLElement, menu: VideoMenu): Promise<void> {
  const from = player.controls.menu;
  player.controls.open(menu);
  await element.updateComplete;
  const place = [`[data-menu="${from}"]`, '[aria-checked="true"]', '[role^="menuitem"]'].map((one) => box.querySelector<HTMLElement>(`.video-menu ${one}`)).find((one) => one !== null);
  place?.focus();
}

/** Closes the menu: the focus it had goes back to the gear. */
function leave(player: ArticleVideoPlayer, box: HTMLElement): void {
  box.querySelector<HTMLElement>('[part~="article-video-settings"]')?.focus();
  player.controls.close();
}

/** Every key that is pressed in the video, its controls or its menu. One that does something here does nothing else in the page. */
export function pressVideoKey(element: TasukeElement, player: ArticleVideoPlayer, event: KeyboardEvent): void {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as HTMLElement;
  const place: VideoKeyPlace = target.matches('video') ? 'PICTURE' : target.matches('.video-time') ? 'TIME' : 'OTHER';
  if (!walkMenu(element, player, event, target) && !player.controls.key(event.key, place)) return;
  event.preventDefault();
  event.stopPropagation();
}

function walkMenu(element: TasukeElement, player: ArticleVideoPlayer, { key, currentTarget }: KeyboardEvent, target: HTMLElement): boolean {
  const [box, menu] = [currentTarget as HTMLElement, target.closest('.video-menu')];
  if (menu === null) return false;
  if (key === 'Escape' || key === 'Tab') {
    leave(player, box);
    return key === 'Escape'; // Tab goes on from the gear
  }
  const items = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  const at = items.indexOf(target);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[key];
  if (to !== undefined) items.at(to % items.length)?.focus();
  else if (key === 'ArrowLeft' && player.controls.menu !== 'MAIN') void go(element, player, box, 'MAIN');
  else if (key === 'ArrowRight' && player.controls.menu === 'MAIN') target.click();
  else return false;
  return true;
}
