import { css, html, nothing, unsafeCSS } from 'lit';
import { ref } from 'lit/directives/ref.js';
import { formatClock } from '../format/clock.js';
import { BOTTOM_BAR_PROPERTY } from './academy-bar.js';
import type { AcademyHost } from './academy-courses.js';
import { WIDE } from './academy-menu.js';
import type { BesideVideo, PlayableVideo } from './article-video.js';
import { expandSides, reduceSides } from './icons.js';
import { renderVideoKey } from './video-controls.js';

/** How much room the video needs beside its lines: measured in its text, which the customer may have made larger. */
const BESIDE_VIDEO = css`stage (width >= 46em)`;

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
  .video-script {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto minmax(0, 1fr);
    gap: var(--_space-2);
    padding: var(--_space-4) calc(var(--_page-side) - var(--_space-3)) var(--_space-3);
    color: var(--_on-lead);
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
    /* As large as the window lets it be with its controls over the foot of the page, which goes with the reader. */
    .cover-page .video-stage.expanded {
      --_widest: calc(80dvh * 16 / 9);
      scroll-margin-block-end: calc(var(${unsafeCSS(BOTTOM_BAR_PROPERTY)}, 0px) + var(--_space-4));
    }
    .video-stage.expanded > .video-script {
      display: none;
    }
    .video-stage:not(.expanded):has(> .video-script) {
      display: grid;
      grid-template-columns: minmax(0, var(--_widest)) minmax(clamp(17em, 31cqi, 24em), 1fr);
    }
    /* As tall as the video, however much it says. */
    .video-script {
      block-size: 0;
      min-block-size: 100%;
      padding-inline: var(--_space-3);
    }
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

/**
 * All that the video says, beside it (ADR-0181): a press on a line plays it from there, and the one that is said is marked. A button of the bar gives its place to the video. Nothing where the
 * video has no subtitles, or they did not arrive. Parts `article-video-script`, `article-video-line` and `article-video-expand`.
 */
export function renderVideoScript(host: AcademyHost, video: PlayableVideo, room: VideoRoom): BesideVideo | undefined {
  const { player, follow } = video;
  const { script, lineNow } = player.captions;
  if (script === undefined || script.lines.length === 0) return undefined;
  const now = player.state === 'READY' ? lineNow : undefined;
  const { expanded } = room;
  const key = renderVideoKey('article-video-expand', host.t(expanded ? 'academy.reduceVideo' : 'academy.expandVideo'), expanded ? reduceSides('') : expandSides(''), (event) => void changeRoom(video, room, event.currentTarget as Element));
  const content = html`<section class="video-script" part="article-video-script" lang=${host.language} aria-labelledby="video-script-title">
    <h3 id="video-script-title">${host.t('academy.videoSays')}</h3>
    <ol lang=${script.language} @keydown=${walkLines}>
      ${script.lines.map(
        ({ start, text }, place) =>
          html`<li ${ref(place === now ? follow : undefined)}>
            <button type="button" class="video-line" part="article-video-line" tabindex=${place === (now ?? 0) ? 0 : -1} aria-current=${place === now ? 'true' : nothing} @click=${() => void player.playFrom(start)}>
              <span class="video-moment">${formatClock(Math.floor(start))}</span> <span>${text}</span>
            </button>
          </li>`,
      )}
    </ol>
  </section>`;
  return { content, key, expanded };
}
