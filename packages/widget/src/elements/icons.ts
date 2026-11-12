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
export const plus = (className: string): TemplateResult => icon(className, svg`<path d="M10 4.5v11M4.5 10h11" />`);
export const send = (className: string): TemplateResult => icon(className, svg`<path d="M10 16V4.5M5 9.5l5-5 5 5" />`);
