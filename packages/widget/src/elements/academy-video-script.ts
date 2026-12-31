import { css, html, nothing, unsafeCSS } from 'lit';
import type { TemplateResult } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { formatClock } from '../format/clock.js';
import { BOTTOM_BAR_PROPERTY, FOOT_PROPERTY } from './academy-bar.js';
import type { AcademyHost } from './academy-courses.js';
import { WIDE } from './academy-menu.js';
import type { BesideVideo, PlayableVideo } from './article-video.js';
import { expandSides, reduceSides } from './icons.js';
import { renderVideoKey } from './video-controls.js';

/** How much room the video needs beside its lines: measured in its text, which the customer may have made larger. */
const BESIDE_VIDEO = css`stage (width >= 56em)`;

export const videoScriptStyles = css`
  /* From edge to edge of the page, on a ground of its own: whatever is under it is another section. */
  .cover-page .article-video {
    container: stage / inline-size;
    margin-block: var(--_space-2);
    margin-inline: calc(-1 * var(--_page-side));
    background: var(--_lead);
  }
  /* As large as the page gives it, and never so tall that its controls are out of sight. */
  .cover-page .video-stage {
    --_widest: calc(min(40rem, 70dvh) * 16 / 9);
  }
  .cover-page .video-box:not(.full) .video-frame,
  .cover-page .video-stage > div > .video-frame {
    max-width: var(--_widest);
    max-block-size: none;
    margin-inline: auto;
    background: none;
  }
  /* Beside the others of its topic it stays in its column. */
  @container ${WIDE} {
    .cover-page .with-aside .article-video {
      --_page-side: var(--_space-4);
      margin-inline: 0;
      border-radius: var(--_radius-card);
      overflow: clip;
    }
  }
  .cover-page .article-video .field-error {
    padding-inline: var(--_page-side);
    border: 0;
    background: var(--_surface);
  }
  .video-side {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    padding: var(--_space-3) calc(var(--_page-side) - var(--_space-3));
    color: var(--_on-lead);
  }
  .video-side.video-script {
    grid-template-rows: auto minmax(0, 1fr);
    gap: var(--_space-2);
    padding-block-start: var(--_space-4);
  }
  .video-side.tabbed {
    grid-template-rows: auto minmax(0, 1fr);
    padding-block-start: 0;
  }
  .video-tabs {
    display: flex;
    gap: var(--_space-1);
    margin-inline: calc(var(--_space-3) - var(--_page-side));
    padding-inline: calc(var(--_page-side) - var(--_space-3));
    border-block-end: 1px solid color-mix(in srgb, var(--_on-lead) 32%, var(--_lead));
  }
  .video-tab {
    min-height: 3.375rem;
    padding: 0 var(--_space-3);
    border: 0;
    background: none;
    color: color-mix(in srgb, var(--_on-lead) 82%, var(--_lead));
    font-size: 1rem;
    font-weight: 600;
    cursor: pointer;
  }
  .video-tab[aria-selected='true'] {
    box-shadow: inset 0 -3px 0 var(--_product-highlight, var(--_on-lead));
    color: inherit;
    font-weight: 800;
  }
  .video-tab:hover {
    color: inherit;
  }
  .video-tab:focus-visible {
    outline-color: currentColor;
    outline-offset: -4px;
  }
  .video-panel {
    min-height: 0;
    max-block-size: 19rem;
    overflow-y: auto;
  }
  .tabbed > .video-panel {
    padding-block-start: var(--_space-2);
  }
  .video-panel > .video-script {
    display: grid;
    grid-template-rows: minmax(0, 1fr);
    block-size: 100%;
  }
  .video-script h3 {
    padding-inline: var(--_space-3);
    font-size: 1.0625rem;
  }
  .video-script ol {
    position: relative;
    max-block-size: 15rem;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }
  .video-line {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    align-items: center;
    gap: var(--_space-3);
    width: 100%;
    min-height: var(--_tap);
    padding: var(--_space-2) var(--_space-3);
    border: 0;
    border-radius: var(--_radius-control);
    background: none;
    font-size: 0.9375rem;
    line-height: 1.35;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .video-line:hover {
    background: color-mix(in srgb, var(--_on-lead) 14%, var(--_lead));
  }
  .video-line[aria-current] {
    background: var(--_on-lead);
    color: var(--_lead);
  }
  .video-line:focus-visible {
    outline-color: currentColor;
    outline-offset: -3px;
  }
  .video-moment {
    min-width: 2.25rem;
    font-weight: 700;
    font-variant-numeric: tabular-nums;
  }
  /* Only what is beside the video gives it its place, and nothing is when it fills the screen. */
  [part~='article-video-expand'] {
    display: none;
  }
  @container ${BESIDE_VIDEO} {
    .video-box:not(.full) [part~='article-video-expand'] {
      display: grid;
    }
    /* As large as the window lets it be between the line of its course and the foot of the page, which grows with the text: its controls are never under it. */
    .cover-page .video-stage.expanded {
      --_widest: calc(min(80dvh, 100dvh - 5rem - var(${unsafeCSS(FOOT_PROPERTY)}, 4.5rem) - var(--_space-2)) * 16 / 9);
      scroll-margin-block: 5rem calc(var(${unsafeCSS(BOTTOM_BAR_PROPERTY)}, 0px) + var(--_space-4));
    }
    .video-stage.expanded > .video-side {
      display: none;
    }
    .video-stage:not(.expanded):has(> .video-side) {
      display: grid;
      grid-template-columns: minmax(0, var(--_widest)) minmax(clamp(18em, 33cqi, 32em), 1fr);
    }
    /* As tall as the video, however much it says. */
    .video-side {
      box-sizing: border-box;
      block-size: 0;
      min-block-size: 100%;
      padding-inline: var(--_space-3);
    }
    .video-side:not(.tabbed, .video-script) {
      grid-template-rows: minmax(0, 1fr);
    }
    .video-tabs {
      margin-inline: calc(-1 * var(--_space-3));
      padding-inline: var(--_space-3);
    }
    .video-panel,
    .video-script ol {
      max-block-size: none;
    }
  }
`;

/** The keys that go from one line to another; the place of the line they go to. */
const STEPS: Readonly<Record<string, (at: number, last: number) => number>> = {
  ArrowDown: (at) => at + 1,
  ArrowUp: (at) => at - 1,
  Home: () => 0,
  End: (_at, last) => last,
};

/** The lines are one stop of the keyboard: a long video has hundreds, and the article is after them. */
function walkLines(event: KeyboardEvent): void {
  const lines = [...(event.currentTarget as Element).querySelectorAll<HTMLElement>('.video-line')];
  const to = STEPS[event.key]?.(lines.indexOf(event.target as HTMLElement), lines.length - 1);
  if (to === undefined) return;
  event.preventDefault();
  lines[Math.min(lines.length - 1, Math.max(0, to))]?.focus();
}

/** Of the browser and not of a product: it is how this person watches. */
const EXPANDED = 'tasuke.academy.video-expanded';

/** Whether the customer left the video in the place of what it says. */
export function isVideoExpanded(): boolean {
  try {
    return globalThis.localStorage.getItem(EXPANDED) === 'true';
  } catch {
    return false;
  }
}

export function keepVideoExpanded(expanded: boolean): void {
  try {
    globalThis.localStorage.setItem(EXPANDED, String(expanded));
  } catch {
    // Private browsing or a full storage: it stays so for this visit.
  }
}

/** Whether the video has the place of what it says, and what changes it. */
export interface VideoRoom {
  readonly expanded: boolean;
  /** Answers once it is drawn. */
  readonly toggle: () => Promise<unknown>;
}

/** The whole video is left in sight, with its controls, and in the list the line that is said. */
async function changeRoom({ follow }: PlayableVideo, { toggle }: VideoRoom, button: Element): Promise<void> {
  const stage = button.closest('.video-stage');
  await toggle();
  follow(stage?.querySelector('.video-line[aria-current]')?.parentElement ?? undefined);
  stage?.scrollIntoView?.({ block: 'nearest' });
}

/** What the panel beside the video of a lesson shows. */
export type VideoTab = 'content' | 'script';
const TABS = [
  { tab: 'content', key: 'academy.courseContent' },
  { tab: 'script', key: 'academy.videoSays' },
] as const;

/** The course of a lesson, for the panel beside its video. `content`: `titled` where no tab names it. `choose` answers once the tab is drawn. */
export interface CourseBeside {
  readonly content: (titled: boolean) => TemplateResult;
  readonly tab: VideoTab;
  readonly choose: (tab: VideoTab) => Promise<unknown>;
}

/** The lines of the video, and which one is said. A press on one plays it from there. Part `article-video-line`. */
function renderLines(video: PlayableVideo): TemplateResult {
  const { player, follow } = video;
  const { script, lineNow } = player.captions;
  const now = player.state === 'READY' ? lineNow : undefined;
  return html`<ol lang=${script?.language ?? nothing} @keydown=${walkLines}>
    ${script?.lines.map(
      ({ start, text }, place) =>
        html`<li ${ref(place === now ? follow : undefined)}>
          <button type="button" class="video-line" part="article-video-line" tabindex=${place === (now ?? 0) ? 0 : -1} aria-current=${place === now ? 'true' : nothing} @click=${() => void player.playFrom(start)}>
            <span class="video-moment">${formatClock(Math.floor(start))}</span> <span>${text}</span>
          </button>
        </li>`,
    )}
  </ol>`;
}

/** The tabs of the panel, which are one stop of the keyboard, and the one that is open. Parts `video-tab`, and those of what each one shows. */
function renderTabs(host: AcademyHost, video: PlayableVideo, { content, tab: chosen, choose }: CourseBeside): TemplateResult {
  const go = async (tab: VideoTab, from: Element): Promise<void> => {
    const list = from.closest('[role=tablist]');
    await choose(tab);
    list?.querySelector<HTMLElement>(`#video-tab-${tab}`)?.focus();
    video.follow(list?.parentElement?.querySelector('.video-line[aria-current]')?.parentElement ?? undefined);
  };
  const walk = (event: KeyboardEvent): void => {
    const at = TABS.findIndex(({ tab }) => tab === chosen);
    const to = { ArrowRight: (at + 1) % TABS.length, ArrowLeft: (at + TABS.length - 1) % TABS.length, Home: 0, End: TABS.length - 1 }[event.key];
    const next = to === undefined ? undefined : TABS[to];
    if (next === undefined) return;
    event.preventDefault();
    void go(next.tab, event.currentTarget as Element);
  };
  return html`<div role="tablist" class="video-tabs" aria-label=${host.t('academy.besideVideo')} @keydown=${walk}>
      ${TABS.map(
        ({ tab, key }) =>
          html`<button type="button" role="tab" id="video-tab-${tab}" class="video-tab" part="video-tab" aria-selected=${tab === chosen ? 'true' : 'false'} aria-controls="video-panel" tabindex=${tab === chosen ? 0 : -1} @click=${(event: Event) => void go(tab, event.currentTarget as Element)}>
            ${host.t(key)}
          </button>`,
      )}
    </div>
    <div role="tabpanel" id="video-panel" class="video-panel" aria-labelledby="video-tab-${chosen}">
      ${chosen === 'content' ? content(false) : html`<div class="video-script" part="article-video-script">${renderLines(video)}</div>`}
    </div>`;
}

/**
 * What goes beside the video of an article in a portal: the content of its course and all that the video says, a tab for each (ADR-0186), or the only one of them there is. A button of the bar gives
 * its place to the video. Nothing outside a course where the video has no subtitles, or they did not arrive. Parts `article-video-script` and `article-video-expand`, and those of the tabs.
 */
export function renderBesideVideo(host: AcademyHost, video: PlayableVideo, room: VideoRoom, course?: CourseBeside): BesideVideo | undefined {
  const { script } = video.player.captions;
  const speaks = script !== undefined && script.lines.length > 0;
  if (!speaks && course === undefined) return undefined;
  const { expanded } = room;
  const key = renderVideoKey('article-video-expand', host.t(expanded ? 'academy.reduceVideo' : 'academy.expandVideo'), expanded ? reduceSides('') : expandSides(''), (event) => void changeRoom(video, room, event.currentTarget as Element));
  const content =
    course === undefined
      ? html`<section class="video-side video-script" part="article-video-script" lang=${host.language} aria-labelledby="video-script-title">
          <h3 id="video-script-title">${host.t('academy.videoSays')}</h3>
          ${renderLines(video)}
        </section>`
      : speaks
        ? html`<div class="video-side tabbed" lang=${host.language}>${renderTabs(host, video, course)}</div>`
        : html`<div class="video-side" lang=${host.language}><div class="video-panel">${course.content(true)}</div></div>`;
  return { content, key, expanded };
}
