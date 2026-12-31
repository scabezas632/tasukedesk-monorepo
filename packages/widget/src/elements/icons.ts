import { html, svg } from 'lit';
import type { TemplateResult } from 'lit';

// The widget's few icons, authored as inline SVG in one stroke weight (1.75 on a 20 grid), drawn in currentColor and hidden
// from assistive technology: the control around each one carries the words.

const icon = (className: string, paths: TemplateResult): TemplateResult =>
  html`<svg class=${className} viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`;

export const chevron = (className: string): TemplateResult => icon(className, svg`<path d="M8 5l5 5-5 5" />`);
export const back = (className: string): TemplateResult => icon(className, svg`<path d="M12 5l-5 5 5 5" />`);
export const close = (className: string): TemplateResult => icon(className, svg`<path d="M5 5l10 10M15 5L5 15" />`);
export const speech = (className: string): TemplateResult =>
  icon(className, svg`<path d="M4 4.5h12a1.5 1.5 0 0 1 1.5 1.5v7a1.5 1.5 0 0 1-1.5 1.5H9l-4 3v-3H4A1.5 1.5 0 0 1 2.5 13V6A1.5 1.5 0 0 1 4 4.5z" />`);
export const clock = (className: string): TemplateResult => icon(className, svg`<circle cx="10" cy="10" r="7.25" /><path d="M10 6v4.25l2.75 1.75" />`);
export const check = (className: string): TemplateResult => icon(className, svg`<path d="M4.5 10.5l3.5 3.5 7.5-8" />`);
export const crossCircle = (className: string): TemplateResult => icon(className, svg`<circle cx="10" cy="10" r="7.25" /><path d="M7.5 7.5l5 5M12.5 7.5l-5 5" />`);
export const plus = (className: string): TemplateResult => icon(className, svg`<path d="M10 4.5v11M4.5 10h11" />`);
export const send = (className: string): TemplateResult => icon(className, svg`<path d="M10 16V4.5M5 9.5l5-5 5 5" />`);
export const paperclip = (className: string): TemplateResult =>
  icon(className, svg`<path d="M17.4 9.4l-7.4 7.4a4.75 4.75 0 0 1-6.7-6.7l7.4-7.4a3.15 3.15 0 0 1 4.45 4.45l-7.4 7.4a1.6 1.6 0 0 1-2.25-2.25l6.7-6.7" />`);
export const camera = (className: string): TemplateResult =>
  icon(
    className,
    svg`<path d="M3.5 6.5h3l1.5-2h4l1.5 2h3A1.5 1.5 0 0 1 18 8v7a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 2 15V8a1.5 1.5 0 0 1 1.5-1.5z" /><circle cx="10" cy="11.25" r="2.75" />`,
  );
export const record = (className: string): TemplateResult => icon(className, svg`<circle cx="10" cy="10" r="7" /><circle cx="10" cy="10" r="3.25" fill="currentColor" />`);
export const play = (className: string): TemplateResult => icon(className, svg`<path d="M7 4.75v10.5L15.5 10z" fill="currentColor" />`);
export const pause = (className: string): TemplateResult => icon(className, svg`<path d="M7 5v10M13 5v10" stroke-width="3" />`);
const speaker = svg`<path d="M3.25 8v4h2.75l4 3.25V4.75L6 8z" />`;
export const volume = (className: string): TemplateResult => icon(className, svg`${speaker}<path d="M12.75 7.5a3.5 3.5 0 0 1 0 5M15 5.25a6.7 6.7 0 0 1 0 9.5" />`);
export const muted = (className: string): TemplateResult => icon(className, svg`${speaker}<path d="m13 8 4 4M17 8l-4 4" />`);
export const subtitles = (className: string): TemplateResult => icon(className, svg`<rect x="2.25" y="4.25" width="15.5" height="11.5" rx="2" /><path d="M5.5 9.25h2.25M10.25 9.25h4.25M5.5 12.25h4.25M12.25 12.25h2.25" />`);
export const gear = (className: string): TemplateResult => icon(className, svg`<path d="M8.6 4.58L8.72 2.36L11.28 2.36L11.4 4.58L12.84 5.17L14.5 3.69L16.31 5.5L14.83 7.16L15.42 8.6L17.64 8.72L17.64 11.28L15.42 11.4L14.83 12.84L16.31 14.5L14.5 16.31L12.84 14.83L11.4 15.42L11.28 17.64L8.72 17.64L8.6 15.42L7.16 14.83L5.5 16.31L3.69 14.5L5.17 12.84L4.58 11.4L2.36 11.28L2.36 8.72L4.58 8.6L5.17 7.16L3.69 5.5L5.5 3.69L7.16 5.17z" /><circle cx="10" cy="10" r="2.4" />`);
export const fullScreen = (className: string): TemplateResult => icon(className, svg`<path d="M3.5 7.25V3.5h3.75M12.75 3.5h3.75v3.75M16.5 12.75v3.75h-3.75M7.25 16.5H3.5v-3.75" />`);
export const leaveFullScreen = (className: string): TemplateResult => icon(className, svg`<path d="M7.25 3.5v3.75H3.5M16.5 7.25h-3.75V3.5M12.75 16.5v-3.75h3.75M3.5 12.75h3.75v3.75" />`);
/** The video takes the place of what is beside it, or gives it back: to the sides, where the ones of the full screen go to the corners. */
export const expandSides = (className: string): TemplateResult => icon(className, svg`<path d="M6.25 6.25L2.5 10l3.75 3.75M13.75 6.25L17.5 10l-3.75 3.75M2.5 10h15" />`);
export const reduceSides = (className: string): TemplateResult => icon(className, svg`<path d="M4 6.25L7.75 10L4 13.75M16 6.25L12.25 10L16 13.75M1.75 10h6M18.25 10h-6" />`);
export const stop = (className: string): TemplateResult => icon(className, svg`<rect x="5" y="5" width="10" height="10" rx="1.75" fill="currentColor" />`);
const microphonePaths = svg`<rect x="7.5" y="2.5" width="5" height="9" rx="2.5" /><path d="M4.75 9.25a5.25 5.25 0 0 0 10.5 0M10 14.5v3M7.5 17.5h5" />`;
export const microphone = (className: string): TemplateResult => icon(className, microphonePaths);
export const microphoneOff = (className: string): TemplateResult => icon(className, svg`${microphonePaths}<path d="M3.5 3.5l13 13" />`);
export const info = (className: string): TemplateResult => icon(className, svg`<circle cx="10" cy="10" r="7.25" /><path d="M10 9.25v4.25M10 6.5v.01" />`);
export const bulb = (className: string): TemplateResult =>
  icon(className, svg`<path d="M7.5 13.5a5 5 0 1 1 5 0c-.5.35-.75.8-.75 1.5h-3.5c0-.7-.25-1.15-.75-1.5zM8.5 17.5h3" />`);
export const warning = (className: string): TemplateResult => icon(className, svg`<path d="M10 3.25l7.25 13H2.75zM10 8v4M10 14.25v.01" />`);
export const wrench = (className: string): TemplateResult =>
  icon(className, svg`<path d="M16.67 6.25a3.75 3.75 0 0 1-5 3.5L6.25 15.17a1.58 1.58 0 0 1-2.25-2.25L9.42 7.5a3.75 3.75 0 0 1 4.75-4.75l-2.34 2.33 2.25 2.25 2.34-2.33c.16.42.25.83.25 1.25z" />`);
/** What each lesson of a course is: a text, a video and an exam. */
export const page = (className: string): TemplateResult => icon(className, svg`<path d="M11.75 2.75h-6A1.25 1.25 0 0 0 4.5 4v12a1.25 1.25 0 0 0 1.25 1.25h8.5A1.25 1.25 0 0 0 15.5 16V6.5zM11.75 2.75V6.5h3.75M7.5 10.25h5M7.5 13.25h5" />`);
export const film = (className: string): TemplateResult => icon(className, svg`<rect x="2.25" y="4.25" width="15.5" height="11.5" rx="2" /><path d="M8.5 7.75v4.5L12 10z" fill="currentColor" />`);
export const checklist = (className: string): TemplateResult => icon(className, svg`<rect x="3" y="3" width="14" height="14" rx="2" /><path d="M6 7.5l1 1 1.75-2M6 12.5l1 1 1.75-2M11.25 7.75h2.75M11.25 12.75h2.75" />`);
export const award = (className: string): TemplateResult => icon(className, svg`<circle cx="10" cy="7.5" r="4.75" /><path d="M7.1 11.4L6 17.25l4-2.25 4 2.25-1.1-5.85" />`);
export const magnifier = (className: string): TemplateResult => icon(className, svg`<circle cx="8.75" cy="8.75" r="5.25" /><path d="M12.6 12.6l4.15 4.15" />`);
export const hand = (className: string): TemplateResult =>
  icon(
    className,
    svg`<path d="M5.5 11V5.75a1.5 1.5 0 0 1 3 0V9.5M8.5 9.25V4a1.5 1.5 0 0 1 3 0v5.25M11.5 9.25v-4a1.5 1.5 0 0 1 3 0v4.5M14.5 8.25a1.5 1.5 0 0 1 3 0v3.5c0 3.5-2.4 5.75-6 5.75-2.6 0-4.1-1-5.4-3l-2.6-4a1.4 1.4 0 0 1 2.3-1.6L5.5 11" />`,
  );
export const up = (className: string): TemplateResult => icon(className, svg`<path d="M5 12l5-5 5 5" />`);
export const pencil = (className: string): TemplateResult => icon(className, svg`<path d="M12.75 4.25l3 3L7 16l-3.75.75L4 13zM11 6l3 3" />`);
export const down = (className: string): TemplateResult => icon(className, svg`<path d="M5 8l5 5 5-5" />`);
export const menu = (className: string): TemplateResult => icon(className, svg`<path d="M3.5 5.75h13M3.5 10h13M3.5 14.25h13" />`);
export const more = (className: string): TemplateResult =>
  icon(className, svg`<circle cx="4.75" cy="10" r=".6" fill="currentColor" /><circle cx="10" cy="10" r=".6" fill="currentColor" /><circle cx="15.25" cy="10" r=".6" fill="currentColor" />`);
export const house = (className: string): TemplateResult => icon(className, svg`<path d="M3.25 9.25L10 3.25l6.75 6M5.25 7.75v8.75h9.5V7.75M8.25 16.5v-4.25h3.5v4.25" />`);
export const steps = (className: string): TemplateResult =>
  icon(className, svg`<path d="M8.75 5h8M8.75 10h8M8.75 15h8M3.25 3.75l1.25-.5V7.5M3.25 7.5h2.5M3.25 12a1.25 1.25 0 0 1 2.5.4c0 1.25-2.5 1.6-2.5 2.9h2.5" />`);
export const route = (className: string): TemplateResult => icon(className, svg`<circle cx="5" cy="15" r="2" /><circle cx="15" cy="5" r="2" /><path d="M7 15h5.5a2.5 2.5 0 0 0 0-5h-5a2.5 2.5 0 0 1 0-5H13" />`);
export const book = (className: string): TemplateResult => icon(className, svg`<path d="M10 5.75C8.2 4.4 5.75 3.95 2.9 4.2V15c2.85-.25 5.3.15 7.1 1.5 1.8-1.35 4.25-1.75 7.1-1.5V4.2c-2.85-.25-5.3.2-7.1 1.55zM10 5.75V16.5" />`);
export const building = (className: string): TemplateResult => icon(className, svg`<path d="M4.25 16.5V4.25h7.5V16.5M11.75 8.25h4v8.25M2.5 16.5h15M7 7.4h2M7 10.4h2M7 13.4h2" />`);
export const eye = (className: string): TemplateResult => icon(className, svg`<path d="M2.5 10c1.7-3.3 4.4-5 7.5-5s5.8 1.7 7.5 5c-1.7 3.3-4.4 5-7.5 5s-5.8-1.7-7.5-5z" /><circle cx="10" cy="10" r="2.25" />`);
export const lock = (className: string): TemplateResult => icon(className, svg`<rect x="4.75" y="9" width="10.5" height="8" rx="1.5" /><path d="M7 9V6.5a3 3 0 0 1 6 0V9" />`);
export const outside = (className: string): TemplateResult => icon(className, svg`<path d="M11.5 3.75h4.75V8.5M16 4l-6.5 6.5M8 5H5.25C4.4 5 3.75 5.65 3.75 6.5v8.25c0 .85.65 1.5 1.5 1.5h8.25c.85 0 1.5-.65 1.5-1.5V12" />`);
