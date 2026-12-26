import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import type { CustomerBulletin } from '@tasuke/sdk';
import { formatShortDay, formatTime, isSameDay } from '../format/dates.js';
import { bulletinEn, bulletinEs } from '../i18n/messages.js';
import type { Locale } from '../i18n/messages.js';
import { textOf, translate } from '../i18n/translate.js';
import { serviceColors } from '../theme/theme.js';
import { back, check, chevron, crossCircle, down, up, warning } from './icons.js';

// The incidents of the service as the customer reads them (ADR-0173 §4; designs 15A, 16C, 17A, 19B). Everything they say is text, drawn as text; never who wrote it,
// nor the name of a product of the team.

/** What the drawing needs of its element. */
interface View {
  readonly language: Locale;
}

type Key = keyof typeof bulletinEs;

const say = (view: View, key: Key, params?: Readonly<Record<string, string>>): string => textOf(view.language === 'en' ? bulletinEn : bulletinEs, key, params);

/** «Estado del servicio», which also names the launcher's header over a detail. */
export const bulletinStatus = (language: Locale): string => say({ language }, 'status');

/** The worst impact an incident says of its components; `incident` when it says none this version knows. */
function impactOf(item: CustomerBulletin): 'down' | 'degraded' | 'incident' {
  const impacts = item.components.map((component) => component.impact as string);
  if (impacts.includes('DOWN')) return 'down';
  return impacts.includes('DEGRADED') ? 'degraded' : 'incident';
}

/** «10:40», with its day when it was not today. */
function moment(view: View, iso: string): string {
  const time = formatTime(iso, view.language);
  return isSameDay(iso, new Date()) ? time : `${formatShortDay(iso, view.language, new Date())}, ${time}`;
}

/** «Desde las 09:12», «Resuelto a las 11:17», with the day when it was not today (Spanish says «la» before one o'clock). */
function at(view: View, iso: string, keys: { readonly today: Key; readonly one: Key; readonly day: Key }): string {
  const time = formatTime(iso, view.language);
  if (!isSameDay(iso, new Date())) return say(view, keys.day, { time, day: formatShortDay(iso, view.language, new Date()) });
  return say(view, /^0?1:/.test(time) ? keys.one : keys.today, { time });
}

const stageOf = (view: View, stage: string): string => (Object.hasOwn(bulletinEs, stage) && stage === stage.toUpperCase() ? say(view, stage as Key) : '');

/** «Identificado, 10:40»: the stage and time of the last update; only what this version knows. */
function lastOf(view: View, item: CustomerBulletin): string {
  const last = item.updates[0];
  return last === undefined ? '' : [stageOf(view, last.stage), moment(view, last.at)].filter((words) => words !== '').join(', ');
}

/** «Ingreso, App Onsite», or «iBuilder · Ingreso, App Onsite» when the API names the groups. */
function componentsOf(item: CustomerBulletin): string {
  const groups = new Map<string, string[]>();
  for (const { groupName, name } of item.components) groups.set(groupName ?? '', [...(groups.get(groupName ?? '') ?? []), name]);
  return [...groups].map(([group, names]) => `${group === '' ? '' : `${group} · `}${names.join(', ')}`).join('; ');
}

const iconOf = (item: CustomerBulletin): TemplateResult => (item.closedAt !== null ? check('state-icon') : impactOf(item) === 'down' ? crossCircle('state-icon') : warning('state-icon'));

/** The impact in words beside its icon, never colour alone; a resolved incident says so. */
function renderImpact(view: View, item: CustomerBulletin): TemplateResult {
  const impact = item.closedAt === null ? impactOf(item) : 'resolved';
  return html`<span class="impact" part="bulletin-impact" data-impact=${impact}>${iconOf(item)}${say(view, impact)}</span>`;
}

/** Announces an incident that was not there before, politely and once. The region is always in the page, so that what enters it is heard. */
export function renderNews(view: View, fresh: readonly CustomerBulletin[]): TemplateResult {
  const news = fresh.map((item) => say(view, 'news', { title: item.title, impact: say(view, impactOf(item)) })).join(' ');
  return html`<p class="visually-hidden" part="bulletin-news" role="status">${news}</p>`;
}

/** The home (15A, 19B): a card for the first open incident, a line for every other one, then a green line for each resolved. Nothing without incidents. */
export function renderHomeBulletins(view: View, items: readonly CustomerBulletin[], open: (id: string) => void): TemplateResult | typeof nothing {
  if (items.length === 0) return nothing;
  const current = items.filter((item) => item.closedAt === null);
  const [first, ...others] = current;
  const resolved = items.filter((item) => item.closedAt !== null);
  return html`<section class="bulletins" part="bulletins" aria-label=${say(view, 'status')}>
    ${first === undefined
      ? nothing
      : html`<article class="bulletin-card" part="bulletin-card" aria-labelledby="bulletin-first">
          <p class="bulletin-head">${renderImpact(view, first)}<span class="bulletin-stage" part="bulletin-stage">${lastOf(view, first)}</span></p>
          <h3 id="bulletin-first" part="bulletin-title">${first.title}</h3>
          <p class="bulletin-components" part="bulletin-components">${componentsOf(first)}</p>
          ${first.updates[0] === undefined ? nothing : html`<p class="bulletin-text" part="bulletin-text">${first.updates[0].text}</p>`}
          <button type="button" class="quiet" part="bulletin-open" data-bulletin=${first.id} @click=${() => open(first.id)}>${say(view, 'open')}</button>
        </article>`}
    ${others.map((item) => renderRow(view, item, 'bulletin-line', `${say(view, impactOf(item))}. ${lastOf(view, item)}`, open))}
    ${resolved.map((item) => renderRow(view, item, 'bulletin-resolved', at(view, item.closedAt ?? '', { today: 'resolvedAt', one: 'resolvedAtOne', day: 'resolvedOn' }), open))}
  </section>`;
}

function renderRow(view: View, item: CustomerBulletin, name: 'bulletin-line' | 'bulletin-resolved', meta: string, open: (id: string) => void): TemplateResult {
  return html`<button type="button" class="bulletin-row ${name}" part=${name} data-bulletin=${item.id} @click=${() => open(item.id)}>
    ${iconOf(item)}<span class="bulletin-row-main"><span class="bulletin-row-title">${item.title}</span> <span class="bulletin-row-meta">${meta}</span></span>${chevron('bulletin-chevron')}
  </button>`;
}

/** The new request (16C): one line per open incident that opens in place to show its last update. It is apart from the form's fields, and never takes focus. */
export function renderFormBulletins(view: View, items: readonly CustomerBulletin[], expanded: ReadonlySet<string>, toggle: (id: string) => void): TemplateResult | typeof nothing {
  const current = items.filter((item) => item.closedAt === null);
  if (current.length === 0) return nothing;
  return html`<section class="bulletins" part="bulletins" aria-label=${say(view, 'status')}>
    ${current.map((item) => {
      const shown = expanded.has(item.id);
      return html`<div class="bulletin-disclosure" part="bulletin-disclosure">
        <button type="button" class="bulletin-toggle" part="bulletin-toggle" aria-expanded=${shown ? 'true' : 'false'} aria-controls=${`bulletin-${item.id}`} @click=${() => toggle(item.id)}>
          ${iconOf(item)}<span class="bulletin-row-main"
            ><span class="bulletin-row-title">${item.title}</span> <span class="bulletin-row-meta">${say(view, impactOf(item))}. ${lastOf(view, item)}</span></span
          >${shown ? up('bulletin-chevron') : down('bulletin-chevron')}
        </button>
        <div id=${`bulletin-${item.id}`} class="bulletin-more" ?hidden=${!shown}>
          ${shown && item.updates[0] !== undefined ? html`<p class="bulletin-text" part="bulletin-text">${item.updates[0].text}</p>` : nothing}
        </div>
      </div>`;
    })}
  </section>`;
}

/** The detail (17A): since when, what it affects and every update, newest first. Inside the launcher its header names the view and holds Back (`headed`). */
export function renderBulletinDetail(view: View, item: CustomerBulletin, headed: boolean, actions: { readonly back: () => void; readonly request: () => void }): TemplateResult {
  return html`<div class="bulletin-detail" part="bulletin-detail">
    ${headed
      ? nothing
      : html`<div class="bulletin-top">
          <button type="button" class="quiet bulletin-back" part="bulletin-back" @click=${actions.back}>${back('')}${translate(view.language, 'launcher.back')}</button>
          <h2>${say(view, 'status')}</h2>
        </div>`}
    <p class="bulletin-head">${renderImpact(view, item)}<span class="bulletin-stage" part="bulletin-since">${at(view, item.startedAt ?? item.publishedAt, { today: 'since', one: 'sinceOne', day: 'sinceDay' })}</span></p>
    <h3 id="bulletin-title" part="bulletin-title" tabindex="-1">${item.title}</h3>
    <p class="bulletin-components" part="bulletin-components">${componentsOf(item)}</p>
    <ol class="card bulletin-timeline" part="bulletin-timeline" aria-label=${say(view, 'updates')}>
      ${item.updates.map(
        (update) => html`<li part="bulletin-update">
          <p class="bulletin-when">
            <strong>${stageOf(view, update.stage)}</strong> <time datetime=${update.at}>${moment(view, update.at)}</time>${update.edited ? html` <span>${say(view, 'edited')}</span>` : nothing}
          </p>
          <p class="bulletin-text">${update.text}</p>
        </li>`,
      )}
    </ol>
    <div class="bulletin-foot" part="bulletin-foot">
      <button type="button" class="secondary" part="bulletin-request" @click=${actions.request}>${say(view, 'request')}</button>
    </div>
  </div>`;
}

/** The styles of the above, with the tints. A function, so only the elements that show incidents carry them. */
export const bulletinStyles = () => [
  serviceColors(),
  css`
    .bulletins {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: var(--_space-2);
    }
    .bulletin-card,
    .bulletin-disclosure,
    .bulletin-row {
      border: 1px solid var(--_warn-line);
      border-radius: var(--_radius-card);
      background: var(--_warn-tint);
      color: var(--_ink);
    }
    .bulletin-card {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      justify-items: start;
      gap: var(--_space-1);
      padding: var(--_space-3) var(--_space-4) var(--_space-2);
      box-shadow: var(--_elevation-raised);
    }
    .bulletins h3,
    .bulletin-detail h3 {
      font-size: 1rem;
      overflow-wrap: anywhere;
    }
    .bulletin-head {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--_space-2);
    }
    .impact {
      display: inline-flex;
      align-items: center;
      gap: var(--_space-1);
      min-height: 1.375rem;
      padding: 0 var(--_space-2);
      border: 1px solid var(--_warn-line);
      border-radius: var(--_radius-sm);
      background: var(--_warn-tint);
      font-size: 0.75rem;
      font-weight: 700;
      line-height: 1.2;
    }
    .impact[data-impact='resolved'] {
      border-color: var(--_calm-line);
      background: var(--_calm-tint);
    }
    .state-icon {
      flex: none;
      width: 1.25rem;
      height: 1.25rem;
      color: var(--_warn-icon);
    }
    .impact .state-icon {
      width: 0.875rem;
      height: 0.875rem;
    }
    .impact[data-impact='resolved'] .state-icon,
    .bulletin-resolved .state-icon {
      color: var(--_calm-icon);
    }
    .bulletin-stage,
    .bulletin-components {
      color: var(--_muted);
      font-size: 0.8125rem;
      overflow-wrap: anywhere;
    }
    .bulletin-card .bulletin-stage,
    .bulletin-card .bulletin-components,
    .bulletin-disclosure .bulletin-row-meta,
    .bulletin-row-meta {
      color: var(--_warn-muted);
    }
    .bulletin-text {
      overflow-wrap: anywhere;
      white-space: pre-line;
    }
    /* A long update never pushes «Nueva consulta» away: the detail has all of it. */
    .bulletin-card .bulletin-text {
      display: -webkit-box;
      margin-top: var(--_space-1);
      overflow: hidden;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 5;
    }
    .bulletin-card .quiet {
      padding: 0;
    }
    .bulletin-row,
    .bulletin-toggle {
      display: flex;
      align-items: center;
      gap: var(--_space-3);
      width: 100%;
      min-height: var(--_tap);
      padding: var(--_space-2) var(--_space-3);
      text-align: start;
      cursor: pointer;
    }
    .bulletin-toggle {
      border: 0;
      border-radius: var(--_radius-card);
      background: none;
    }
    .bulletin-resolved {
      border-color: var(--_calm-line);
      background: var(--_calm-tint);
    }
    .bulletin-resolved .bulletin-row-meta {
      color: var(--_calm-muted);
    }
    .bulletin-row-main {
      display: grid;
      flex: 1;
      min-width: 0;
      overflow-wrap: anywhere;
    }
    .bulletin-row-title {
      font-weight: 700;
    }
    .bulletin-row-meta {
      font-size: 0.8125rem;
    }
    .bulletin-chevron {
      flex: none;
      width: 1rem;
      height: 1rem;
    }
    .bulletin-more:not([hidden]) {
      margin: 0 var(--_space-3);
      padding: var(--_space-2) 0 var(--_space-3);
      border-top: 1px solid color-mix(in srgb, var(--_warn-line) 45%, var(--_warn-tint));
    }
    .bulletin-detail {
      display: flex;
      flex: 1;
      flex-direction: column;
      align-items: stretch;
      gap: var(--_space-2);
      padding: var(--_space-4) var(--_space-4) 0;
    }
    .bulletin-top {
      display: grid;
      justify-items: start;
    }
    .bulletin-top h2 {
      font-size: 1.25rem;
    }
    .bulletin-back {
      padding: 0;
    }
    .bulletin-back svg {
      width: 1rem;
      height: 1rem;
    }
    .bulletin-detail h3 {
      font-size: 1.1875rem;
    }
    .bulletin-detail h3:focus:not(:focus-visible) {
      outline: none;
    }
    .bulletin-timeline {
      margin: var(--_space-1) 0 var(--_space-4);
      padding: var(--_space-4);
      list-style: none;
    }
    /* A dot per update, the newest filled, joined by a line: the order says it, the colour only repeats it. */
    .bulletin-timeline li {
      position: relative;
      display: grid;
      gap: var(--_space-1);
      padding: 0 0 var(--_space-4) var(--_space-5);
    }
    .bulletin-timeline li:last-child {
      padding-bottom: 0;
    }
    .bulletin-timeline li::before {
      content: '';
      position: absolute;
      top: 0.3125rem;
      left: 0;
      width: 0.75rem;
      height: 0.75rem;
      border: 2px solid var(--_edge);
      border-radius: 50%;
    }
    .bulletin-timeline li:first-child::before {
      border-color: var(--_accent);
      background: var(--_accent);
    }
    .bulletin-timeline li:not(:last-child)::after {
      content: '';
      position: absolute;
      top: 1.25rem;
      bottom: 0.125rem;
      left: calc(0.375rem - 1px);
      border-left: 2px solid var(--_line);
    }
    .bulletin-when {
      font-size: 0.875rem;
    }
    .bulletin-when time,
    .bulletin-when span {
      margin-inline-start: var(--_space-1);
      color: var(--_muted);
      font-size: 0.8125rem;
    }
    .bulletin-foot {
      display: grid;
      margin-top: auto;
      padding-block: var(--_space-3) var(--_space-4);
    }
  `,
];
