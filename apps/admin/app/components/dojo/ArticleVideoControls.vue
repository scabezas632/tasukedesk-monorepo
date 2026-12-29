<script setup lang="ts">
import { nextTick, onBeforeUnmount, useTemplateRef } from 'vue';
import { articleVideoLabel } from '@tasuke/sdk';
import type { ArticleVideoPlayer, VideoKeyPlace, VideoMenu, VideoOption } from '@tasuke/sdk';
import { formatVideoLength } from '../../utils/article-videos';
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/icons';

/**
 * ADR-0179 §6: the controls of a video, over its picture (the slot, which holds the `<video>`). What they do is of the shared player of the SDK, and here they are only drawn, as the academy draws them
 * (`video-controls.ts` of the widget): change both. `drawn` grows with every change of the player, which is always the same object: it is what draws them again. `plain`: there is nothing to
 * choose but the speed, for whoever is correcting the subtitles.
 */
const props = defineProps<{ player: ArticleVideoPlayer; drawn: number; plain?: boolean }>();
const { t, locale } = useI18n();

const LISTS = {
  QUALITY: { part: 'article-video-quality', name: 'dojo.article.video.quality' },
  SUBTITLES: { part: 'article-video-subtitles', name: 'dojo.article.captions.label' },
  AUDIO: { part: 'article-video-audio', name: 'dojo.article.audio.label' },
  SPEED: { part: 'article-video-speed', name: 'dojo.article.video.controls.speed' },
} as const;
const lists = () => props.player.choices.filter(({ menu }) => props.plain !== true || menu === 'SPEED');
const open = () => lists().find(({ menu }) => menu === props.player.controls.menu);
const chosenIn = (options: readonly VideoOption[]) => options.find(({ chosen }) => chosen);
function wordsOf(option: VideoOption | undefined): string {
  switch (option?.kind) {
    case 'AUTOMATIC':
      return option.playing === undefined ? t('dojo.article.video.auto') : t('dojo.article.video.autoNow', { quality: articleVideoLabel(option.playing) });
    case 'QUALITY':
      return articleVideoLabel(option.version);
    case 'NONE':
      return t('dojo.article.captions.off');
    case 'LANGUAGE':
      return t(`dojo.articles.language.${option.language}`);
    case 'SPEED':
      return option.speed === 1 ? t('dojo.article.video.controls.normal') : `${option.speed.toLocaleString(locale.value)}×`;
    case undefined:
      return '';
  }
}

const time = () => Math.min(props.player.time, props.player.length);
const clock = (seconds: number): string => formatVideoLength(Math.floor(seconds));
const loud = () => (props.player.controls.muted ? 0 : props.player.controls.volume);
const valueOf = (event: Event): number => Number((event.target as HTMLInputElement).value);
/** The buttons that are always there, each named by what it does now. */
const keyOf = (part: string, name: string, icon: IconName) => ({ part, icon, label: t(`dojo.article.video.controls.${name}`) });
const toggle = () => (props.player.paused ? keyOf('article-video-toggle', 'play', 'play') : keyOf('article-video-toggle', 'pause', 'pause'));
const mute = () => (loud() === 0 ? keyOf('article-video-mute', 'unmute', 'muted') : keyOf('article-video-mute', 'mute', 'volume'));
const fill = () => (props.player.controls.full ? keyOf('article-video-full-screen', 'leaveFullScreen', 'leave-full-screen') : keyOf('article-video-full-screen', 'fullScreen', 'full-screen'));

const box = useTemplateRef<HTMLElement>('box');
/** One function, the same in every drawing: Vue calls it again with each. */
const hold = (element: unknown): void => props.player.controls.attach((element as HTMLElement | null) ?? undefined);
onBeforeUnmount(() => props.player.controls.attach(undefined));

/** Opens one of the menus with the focus on what is chosen in it; back in the first one, on the list the person comes from. */
async function go(menu: VideoMenu): Promise<void> {
  const from = props.player.controls.menu;
  props.player.controls.open(menu);
  await nextTick();
  const place = [`[data-menu="${from ?? ''}"]`, '[aria-checked="true"]', '[role^="menuitem"]'].map((one) => box.value?.querySelector<HTMLElement>(`.controls__menu ${one}`)).find((one) => one);
  place?.focus();
}
/** Closes the menu: the focus it had goes back to the gear. */
function leave(): void {
  box.value?.querySelector<HTMLElement>('[data-part="article-video-settings"]')?.focus();
  props.player.controls.close();
}
function choose(option: VideoOption): void {
  option.choose();
  leave();
}

/** One that does something here does nothing else in the page. */
function press(event: KeyboardEvent): void {
  if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
  const target = event.target as HTMLElement;
  const place: VideoKeyPlace = target.matches('video') ? 'PICTURE' : target.matches('.controls__time') ? 'TIME' : 'OTHER';
  if (!walk(event.key, target) && !props.player.controls.key(event.key, place)) return;
  event.preventDefault();
  event.stopPropagation();
}
function walk(key: string, target: HTMLElement): boolean {
  const menu = target.closest('.controls__menu');
  if (menu === null) return false;
  if (key === 'Escape' || key === 'Tab') {
    leave();
    return key === 'Escape'; // Tab goes on from the gear
  }
  const items = [...menu.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  const at = items.indexOf(target);
  const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[key];
  if (to !== undefined) items.at(to % items.length)?.focus();
  else if (key === 'ArrowLeft' && props.player.controls.menu !== 'MAIN') void go('MAIN');
  else if (key === 'ArrowRight' && props.player.controls.menu === 'MAIN') target.click();
  else return false;
  return true;
}
const focused = (event: FocusEvent): void => props.player.controls.hold((event.target as Element).matches(':focus-visible'));
</script>

<template>
  <div
    ref="box"
    class="controls"
    :class="{ 'controls--seen': player.controls.shown, 'controls--full': player.controls.full }"
    @keydown="press"
  >
    <div
      :ref="hold"
      class="controls__box"
    >
      <div
        class="controls__picture"
        @pointerdown="player.controls.moved($event.pointerType)"
        @pointermove="player.controls.moved($event.pointerType)"
        @pointerleave="player.controls.left($event.pointerType)"
      >
        <slot />
        <div
          class="controls__bar"
          data-part="article-video-controls"
          @focusin="focused"
          @focusout="player.controls.hold(false)"
        >
          <input
            class="controls__time"
            type="range"
            min="0"
            :max="player.length"
            step="0.1"
            :value="time()"
            :style="{ '--at': player.length === 0 ? 0 : time() / player.length }"
            :aria-label="t('dojo.article.video.controls.progress')"
            :aria-valuetext="t('dojo.article.video.controls.timeOf', { time: clock(time()), length: clock(player.length) })"
            data-part="article-video-time"
            @input="player.seek(valueOf($event))"
          >
          <div class="controls__row">
            <button
              class="controls__key"
              type="button"
              :aria-label="toggle().label"
              :title="toggle().label"
              :data-part="toggle().part"
              @click="player.toggle()"
            >
              <UiIcon :name="toggle().icon" />
            </button>
            <button
              class="controls__key controls__key--mute"
              type="button"
              :aria-label="mute().label"
              :title="mute().label"
              :data-part="mute().part"
              @click="player.controls.toggleMuted()"
            >
              <UiIcon :name="mute().icon" />
            </button>
            <input
              class="controls__volume"
              type="range"
              min="0"
              max="1"
              step="0.05"
              :value="loud()"
              :style="{ '--at': loud() }"
              :aria-label="t('dojo.article.video.controls.volume')"
              data-part="article-video-volume"
              @input="player.controls.setVolume(valueOf($event))"
            >
            <span
              class="controls__clock"
              aria-hidden="true"
              data-part="article-video-clock"
            >{{ clock(time()) }}<span class="controls__length"> / {{ clock(player.length) }}</span></span>
            <button
              v-if="!plain && player.captions.languages.length > 0"
              class="controls__key"
              type="button"
              :aria-label="t('dojo.article.captions.label')"
              :title="t('dojo.article.captions.label')"
              :aria-pressed="player.captions.language === undefined ? 'false' : 'true'"
              data-part="article-video-subtitles-toggle"
              @click="player.captions.toggle()"
            >
              <UiIcon name="subtitles" />
            </button>
            <button
              class="controls__key"
              type="button"
              :aria-label="t('dojo.article.video.controls.settings')"
              :title="t('dojo.article.video.controls.settings')"
              aria-haspopup="menu"
              :aria-expanded="player.controls.menu === undefined ? 'false' : 'true'"
              data-part="article-video-settings"
              @click="player.controls.menu === undefined ? go('MAIN') : player.controls.close()"
            >
              <UiIcon name="gear" />
            </button>
            <button
              v-if="player.controls.canFill"
              class="controls__key"
              type="button"
              :aria-label="fill().label"
              :title="fill().label"
              :data-part="fill().part"
              @click="player.controls.toggleFull()"
            >
              <UiIcon :name="fill().icon" />
            </button>
          </div>
        </div>
        <div
          v-if="player.captions.lines.length > 0"
          class="controls__lines"
          :lang="player.captions.language"
          data-part="article-video-lines"
        >
          <span
            v-for="(line, at) in player.captions.lines"
            :key="at"
          >{{ line }}</span>
        </div>
        <div
          v-if="player.waiting"
          class="controls__waiting"
          role="status"
        >
          <span>{{ t('dojo.article.video.loading') }}</span>
        </div>
      </div>
      <div
        v-if="player.controls.menu !== undefined"
        class="controls__menu"
        role="menu"
        :aria-label="t(open() === undefined ? 'dojo.article.video.controls.settings' : LISTS[open()!.menu].name)"
        data-part="article-video-menu"
      >
        <template v-if="open() === undefined">
          <button
            v-for="{ menu, options } in lists()"
            :key="menu"
            class="controls__item"
            type="button"
            role="menuitem"
            tabindex="-1"
            aria-haspopup="menu"
            :data-menu="menu"
            :data-part="LISTS[menu].part"
            @click="go(menu)"
          >
            <strong>{{ t(LISTS[menu].name) }}</strong> <span>{{ wordsOf(chosenIn(options)) }}</span>
            <UiIcon name="chevron-right" />
          </button>
        </template>
        <template v-else>
          <button
            class="controls__item controls__item--back"
            type="button"
            role="menuitem"
            tabindex="-1"
            @click="go('MAIN')"
          >
            <UiIcon name="chevron-left" /><span class="visually-hidden">{{ t('dojo.article.video.controls.back') }}</span> <strong>{{ t(LISTS[open()!.menu].name) }}</strong>
          </button>
          <button
            v-for="(option, at) in open()!.options"
            :key="at"
            class="controls__item"
            type="button"
            role="menuitemradio"
            tabindex="-1"
            :aria-checked="option.chosen ? 'true' : 'false'"
            @click="choose(option)"
          >
            <UiIcon
              v-if="option.chosen"
              name="check"
            /><span>{{ wordsOf(option) }}</span>
          </button>
        </template>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* The colours are the same in both themes: they lie on a picture, which may be of any. */
.controls {
  container-type: inline-size;
  min-inline-size: 0;
}

/* What fills the screen: the picture and, over it or under it, the menu. As large as a finger needs, the buttons grow with the text while the five of them fit. */
.controls__box {
  --key: max(44px, min(var(--tap), 12cqi));

  position: relative;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  color: var(--color-on-film);
}

.controls__picture {
  position: relative;
  grid-area: 1 / 1;
  aspect-ratio: 16 / 9;
  inline-size: 100%;
  max-block-size: 30rem;
  overflow: hidden;
  background: var(--color-selected);
}

.controls--full .controls__box {
  grid-template-rows: minmax(0, 1fr);
  block-size: 100%;
  background: var(--color-film);
}

.controls--full .controls__picture {
  aspect-ratio: auto;
  max-block-size: none;
  block-size: 100%;
  background: none;
}

.controls:not(.controls--seen) .controls__picture {
  cursor: none;
}

.controls__picture :slotted(video) {
  position: absolute;
  inset: 0;
  display: block;
  inline-size: 100%;
  block-size: 100%;
  object-fit: contain;
  outline: none;
}

/* Two lines, light and dark: one of them is seen over any picture. */
.controls__picture:has(video:focus-visible)::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  box-shadow:
    inset 0 0 0 3px var(--color-on-film),
    inset 0 0 0 5px var(--color-film);
  pointer-events: none;
}

.controls__key:focus-visible,
.controls__item:focus-visible,
.controls__time:focus-visible,
.controls__volume:focus-visible {
  outline: 3px solid var(--color-on-film);
  outline-offset: -3px;
}

.controls__bar {
  position: absolute;
  inset-inline: 0;
  inset-block-end: 0;
  display: grid;
  padding: 20px var(--space-2) 4px;
  background: linear-gradient(to top, color-mix(in srgb, var(--color-film) 88%, transparent), color-mix(in srgb, var(--color-film) 66%, transparent) calc(100% - 40px), transparent);
  forced-color-adjust: none;
  transition: opacity var(--motion-quick) var(--ease);
}

/* Not taken out of the page: the keyboard and a screen reader still get to them, and then they are seen. */
.controls:not(.controls--seen) .controls__bar {
  opacity: 0;
  pointer-events: none;
}

.controls__row {
  display: flex;
  align-items: center;
  min-inline-size: 0;
}

.controls__key {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  inline-size: var(--key);
  block-size: var(--key);
  padding: 0;
  color: inherit;
  background: none;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

@media (hover: hover) {
  :is(.controls__key, .controls__item):hover {
    background: color-mix(in srgb, var(--color-on-film) 16%, transparent);
  }
}

.controls__key .icon {
  inline-size: 55%;
  block-size: 55%;
}

.controls__key[aria-pressed='true']::after {
  content: '';
  position: absolute;
  inset-inline: 22%;
  inset-block-end: 12%;
  block-size: 3px;
  background: currentcolor;
  border-radius: 2px;
}

.controls__clock {
  padding-inline: var(--space-2);
  margin-inline-end: auto;
  font-size: var(--text-xs);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

/* A thin line that is taken from well over and under it. The one of the time is 14px over the buttons: what else lies over the picture leaves it room. */
.controls__time,
.controls__volume {
  --dot: 14px;
  --upto: calc(var(--dot) / 2 + (100% - var(--dot)) * var(--at));

  appearance: none;
  block-size: 44px;
  margin: 0;
  background: linear-gradient(to right, var(--color-on-film) var(--upto), color-mix(in srgb, var(--color-on-film) 38%, transparent) var(--upto)) center / calc(100% - 4px) 4px no-repeat;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.controls__time {
  inline-size: 100%;
  margin-block-end: -12px;
}

.controls__volume {
  flex: 0 1 5rem;
  min-inline-size: 0;
}

.controls__time::-webkit-slider-thumb,
.controls__volume::-webkit-slider-thumb {
  appearance: none;
  inline-size: var(--dot);
  block-size: var(--dot);
  background: var(--color-on-film);
  border: 0;
  border-radius: 50%;
}

.controls__time::-moz-range-thumb,
.controls__volume::-moz-range-thumb {
  inline-size: var(--dot);
  block-size: var(--dot);
  background: var(--color-on-film);
  border: 0;
  border-radius: 50%;
}

.controls__lines {
  position: absolute;
  inset-inline: 4%;
  inset-block-end: 5%;
  display: grid;
  gap: 2px;
  justify-items: center;
  font-size: min(max(0.875rem, 2.2cqi), 6cqi); /* about two lines fit over the controls, whatever the size of the text */
  line-height: 1.35;
  text-align: center;
  white-space: pre-line;
  overflow-wrap: anywhere;
  pointer-events: none;
}

.controls--seen .controls__lines {
  inset-block-end: calc(var(--key) + 28px);
}

.controls__lines span {
  padding: 0.05em 0.4em;
  background: color-mix(in srgb, var(--color-film) 82%, transparent);
  border-radius: 3px;
}

/* Only when it takes long enough to be noticed. */
.controls__waiting {
  position: absolute;
  inset: 0;
  display: grid;
  place-content: center;
  pointer-events: none;
  animation: controls-waiting 1ms 500ms both;
}

.controls__waiting span {
  padding: var(--space-1) var(--space-3);
  font-size: var(--text-sm);
  font-weight: 600;
  background: color-mix(in srgb, var(--color-film) 82%, transparent);
  border-radius: var(--radius-sm);
}

@keyframes controls-waiting {
  from {
    opacity: 0;
  }
}

.controls__menu {
  position: absolute;
  grid-area: 1 / 1 / 2 / 2;
  inset-inline-end: var(--space-2);
  inset-block-end: calc(var(--key) + 32px);
  min-inline-size: min(17rem, 100% - 2 * var(--space-2));
  max-inline-size: calc(100% - 2 * var(--space-2));
  max-block-size: calc(100% - var(--key) - 40px);
  padding: var(--space-1);
  overflow: auto;
  overscroll-behavior: contain;
  background: var(--color-film);
  border-radius: var(--radius-md);
  scrollbar-color: color-mix(in srgb, var(--color-on-film) 50%, transparent) transparent;
}

.controls__item {
  display: flex;
  gap: var(--space-2);
  align-items: center;
  inline-size: 100%;
  min-block-size: 44px;
  padding: var(--space-1) var(--space-2);
  font: inherit;
  font-size: var(--text-sm);
  color: inherit;
  text-align: start;
  background: none;
  border: 0;
  border-radius: var(--radius-sm);
  cursor: pointer;
}

.controls__item .icon {
  flex: none;
}

.controls__item strong {
  font-weight: 600;
}

.controls__item[role='menuitem'] > strong + span {
  padding-inline-start: var(--space-3);
  margin-inline-start: auto;
  text-align: end;
}

/* The place of the mark of the one that is chosen. */
.controls__item[aria-checked='false'] {
  padding-inline-start: calc(2 * var(--space-2) + 20px);
}

.controls__item--back {
  border-block-end: 1px solid color-mix(in srgb, var(--color-on-film) 24%, transparent);
  border-radius: var(--radius-sm) var(--radius-sm) 0 0;
}

/* On a phone the picture has no room for it: it opens under it. */
@container (width < 30em) {
  .controls:not(.controls--full) .controls__menu {
    position: static;
    grid-area: 2 / 1;
    min-inline-size: 0;
    max-inline-size: none;
    max-block-size: none;
    border-radius: 0;
  }

  .controls__volume {
    display: none;
  }
}

/* The buttons have their place first, then the second it is at; how long it is was said before it began. */
@container (width < 23em) {
  .controls__length {
    display: none;
  }
}

@container (width < 19.5em) {
  .controls__clock {
    inline-size: 0;
    padding: 0;
    visibility: hidden;
  }
}

/* With a finger the sound is raised with the keys of the phone, and an iPhone leaves the page no other way. */
@media (pointer: coarse) {
  .controls__volume {
    display: none;
  }

  @container (width < 30em) {
    .controls__key--mute {
      display: none;
    }
  }

  @container (20em <= width < 23em) {
    .controls__length {
      display: inline;
    }
  }

  @container (16.5em <= width < 19.5em) {
    .controls__clock {
      inline-size: auto;
      padding-inline: var(--space-2);
      visibility: visible;
    }
  }
}

@media (prefers-reduced-motion: reduce) {
  .controls__bar {
    transition: none;
  }
}
</style>
