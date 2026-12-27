import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { live } from 'lit/directives/live.js';
import type { CustomerBulletin } from '@tasuke/sdk';
import { formatShortDay, formatTime, formatWeekday, isSameDay } from '../format/dates.js';
import { bulletinEn, bulletinEs } from '../i18n/messages.js';
import type { Locale, MessageKey } from '../i18n/messages.js';
import { textOf, translate } from '../i18n/translate.js';
import { serviceColors } from '../theme/theme.js';
import { back, check, chevron, crossCircle, down, hand, up, warning, wrench } from './icons.js';

// The incidents and maintenances of the service as the customer reads them (ADR-0173 §4; designs 15A, 16C, 17A, 18A, 19B). Everything they say is text, drawn as text; never who
// wrote it, nor the name of a product of the team. What is planned is told quietly, in the colours of any other row.

/** What the drawing needs of its element. */
interface View {
  readonly language: Locale;
}

/** «Me pasa lo mismo» of an element: says it of an incident, and whether it is on its way or why it could not be said. */
export interface Affecting {
  readonly mark: (id: string) => void;
  readonly stateOf: (id: string) => 'sending' | MessageKey | undefined;
}

/** What a new request knows of them: the lines the customer opened, by whether each is open now, and the one they write about. */
export interface FormLines {
  readonly opened: ReadonlyMap<string, boolean>;
  readonly toggle: (id: string) => void;
  readonly about: string | undefined;
  readonly choose: (id: string | undefined) => void;
}

type Key = keyof typeof bulletinEs;

/** A maintenance always says when it is (`BulletinFeed` leaves out one that does not). */
type Maintenance = CustomerBulletin & { readonly schedule: NonNullable<CustomerBulletin['schedule']> };
const isMaintenance = (item: CustomerBulletin): item is Maintenance => (item.kind as string) === 'MAINTENANCE';

const DAY_MS = 24 * 60 * 60 * 1000;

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

/** «Sábado 2 de enero, 22:00 a 23:30»: when a maintenance is. It names the day of its end too when it takes a day or more. */
function windowOf(view: View, { startsAt, endsAt }: Maintenance['schedule']): string {
  const [from, to] = [formatTime(startsAt, view.language), formatTime(endsAt, view.language)];
  const weekday = formatWeekday(startsAt, view.language);
  const day = isSameDay(startsAt, new Date()) ? say(view, 'today') : weekday.charAt(0).toUpperCase() + weekday.slice(1);
  if (Date.parse(endsAt) - Date.parse(startsAt) < DAY_MS) return say(view, 'window', { day, from, to });
  return say(view, 'windowOfDays', { day, from, until: formatWeekday(endsAt, view.language), to });
}

/** When a maintenance is; once it began, until when, unless that hour passed; and when it finished. */
function whenOf(view: View, { stage, schedule, closedAt }: Maintenance): string {
  if (closedAt !== null) return at(view, closedAt, { today: 'finishedAt', one: 'finishedAtOne', day: 'finishedOn' });
  if (stage !== 'IN_PROGRESS') return windowOf(view, schedule);
  return Date.parse(schedule.endsAt) > Date.now() ? at(view, schedule.endsAt, { today: 'until', one: 'untilOne', day: 'untilDay' }) : say(view, stage);
}

/** What a line says under its title. */
function metaOf(view: View, item: CustomerBulletin): string {
  if (isMaintenance(item)) return whenOf(view, item);
  if (item.closedAt !== null) return at(view, item.closedAt, { today: 'resolvedAt', one: 'resolvedAtOne', day: 'resolvedOn' });
  return `${say(view, impactOf(item))}. ${lastOf(view, item)}`;
}

/** «Ingreso, App Onsite», or «iBuilder · Ingreso, App Onsite» when the API names the groups. */
function componentsOf(item: CustomerBulletin): string {
  const groups = new Map<string, string[]>();
  for (const { groupName, name } of item.components) groups.set(groupName ?? '', [...(groups.get(groupName ?? '') ?? []), name]);
  return [...groups].map(([group, names]) => `${group === '' ? '' : `${group} · `}${names.join(', ')}`).join('; ');
}

function iconOf(item: CustomerBulletin): TemplateResult {
  if (isMaintenance(item)) return wrench('state-icon');
  if (item.closedAt !== null) return check('state-icon');
  return impactOf(item) === 'down' ? crossCircle('state-icon') : warning('state-icon');
}

/** «Mantención programada»: the stage of a maintenance beside its name; its name alone for a stage this version does not know. */
const MAINTENANCE_STAGES: Readonly<Record<string, Key>> = { SCHEDULED: 'maintenanceScheduled', IN_PROGRESS: 'maintenanceInProgress', FINISHED: 'maintenanceFinished' };

/** The impact in words beside its icon, never colour alone; a resolved incident says so, and a maintenance its stage. */
function renderImpact(view: View, item: CustomerBulletin): TemplateResult {
  const impact = isMaintenance(item) ? 'maintenance' : item.closedAt === null ? impactOf(item) : 'resolved';
  const words = impact === 'maintenance' ? (MAINTENANCE_STAGES[item.stage] ?? impact) : impact;
  return html`<span class="impact" part="bulletin-impact" data-impact=${impact}>${iconOf(item)}${say(view, words)}</span>`;
}

/** Announces a bulletin that was not there before, politely and once. The region is always in the page, so that what enters it is heard. */
export function renderNews(view: View, fresh: readonly CustomerBulletin[]): TemplateResult {
  const news = fresh.map((item) => say(view, 'news', { title: item.title, impact: isMaintenance(item) ? whenOf(view, item) : say(view, impactOf(item)) })).join(' ');
  return html`<p class="visually-hidden" part="bulletin-news" role="status">${news}</p>`;
}

function renderAffected(view: View, { id }: CustomerBulletin, { mark, stateOf }: Affecting, look: 'action' | 'secondary'): TemplateResult {
  return html`<button type="button" class=${look} part="bulletin-affected" aria-disabled=${stateOf(id) === 'sending' ? 'true' : 'false'} @click=${() => mark(id)}>
    ${hand('')}${say(view, 'affected')}
  </button>`;
}

function renderAffectedError(view: View, { id }: CustomerBulletin, { stateOf }: Affecting): TemplateResult | typeof nothing {
  const state = stateOf(id);
  return state === undefined || state === 'sending' ? nothing : html`<p class="field-error" part="bulletin-affected-error" role="alert">${translate(view.language, state)}</p>`;
}

/** Once said (18A): the line that takes the place of the button, and its focus. It says where to follow the incident, and promises no answer. */
function renderNoted(view: View, { id }: CustomerBulletin): TemplateResult {
  return html`<div class="bulletin-noted" part="bulletin-noted" data-noted=${id} tabindex="-1">
    ${check('state-icon')}
    <p><strong>${say(view, 'noted')}</strong> ${say(view, 'notedText')}</p>
  </div>`;
}

/**
 * The home (15A, 19B): a card for the first open incident, a line for every other one, a green line for each resolved, then one for each maintenance. Nothing without any. A line says
 * why «Me pasa lo mismo» failed when it was pressed on the card and another incident took it since.
 */
export function renderHomeBulletins(view: View, items: readonly CustomerBulletin[], open: (id: string) => void, affecting: Affecting): TemplateResult | typeof nothing {
  if (items.length === 0) return nothing;
  const incidents = items.filter((item) => !isMaintenance(item));
  const [first, ...others] = incidents.filter((item) => item.closedAt === null);
  const resolved = incidents.filter((item) => item.closedAt !== null);
  return html`<section class="bulletins" part="bulletins" aria-label=${say(view, 'status')}>
    ${first === undefined
      ? nothing
      : html`<article class="bulletin-card" part="bulletin-card" aria-labelledby="bulletin-first">
          <p class="bulletin-head">${renderImpact(view, first)}<span class="bulletin-stage" part="bulletin-stage">${lastOf(view, first)}</span></p>
          <h3 id="bulletin-first" part="bulletin-title">${first.title}</h3>
          <p class="bulletin-components" part="bulletin-components">${componentsOf(first)}</p>
          ${first.updates[0] === undefined ? nothing : html`<p class="bulletin-text" part="bulletin-text">${first.updates[0].text}</p>`}
          ${first.affected ? renderNoted(view, first) : nothing}
          <div class="bulletin-actions">
            ${first.affected ? nothing : renderAffected(view, first, affecting, 'secondary')}
            <button type="button" class="quiet" part="bulletin-open" data-bulletin=${first.id} @click=${() => open(first.id)}>${say(view, 'open')}</button>
          </div>
          ${first.affected ? nothing : renderAffectedError(view, first, affecting)}
        </article>`}
    ${others.map((item) => [renderRow(view, item, 'bulletin-line', open), renderAffectedError(view, item, affecting)])} ${resolved.map((item) => renderRow(view, item, 'bulletin-resolved', open))}
    ${items.filter(isMaintenance).map((item) => renderRow(view, item, 'bulletin-maintenance', open))}
  </section>`;
}

function renderRow(view: View, item: CustomerBulletin, name: 'bulletin-line' | 'bulletin-resolved' | 'bulletin-maintenance', open: (id: string) => void): TemplateResult {
  return html`<button type="button" class="bulletin-row ${name}" part=${name} data-bulletin=${item.id} @click=${() => open(item.id)}>
    ${iconOf(item)}<span class="bulletin-row-main"><span class="bulletin-row-title">${item.title}</span> <span class="bulletin-row-meta">${metaOf(view, item)}</span></span>${chevron('bulletin-chevron')}
  </button>`;
}

/**
 * The new request (16C): one line per open incident, then per maintenance to come or in progress, that opens in place to show its last update and to say that the request is about it. One the
 * customer opened stays when it is resolved meanwhile, and says so. They are apart from the form's fields, and never take focus.
 */
export function renderFormBulletins(view: View, items: readonly CustomerBulletin[], lines: FormLines): TemplateResult | typeof nothing {
  const current = items.filter((item) => item.closedAt === null || lines.opened.has(item.id));
  if (current.length === 0) return nothing;
  return html`<section class="bulletins" part="bulletins" aria-label=${say(view, 'status')}>
    ${current.map((item) => {
      const shown = lines.opened.get(item.id) === true;
      const look = isMaintenance(item) ? 'bulletin-maintenance' : item.closedAt === null ? '' : 'bulletin-resolved';
      return html`<div class="bulletin-disclosure ${look}" part="bulletin-disclosure">
        <button type="button" class="bulletin-toggle" part="bulletin-toggle" aria-expanded=${shown ? 'true' : 'false'} aria-controls=${`bulletin-${item.id}`} @click=${() => lines.toggle(item.id)}>
          ${iconOf(item)}<span class="bulletin-row-main"
            ><span class="bulletin-row-title">${item.title}</span> <span class="bulletin-row-meta">${metaOf(view, item)}</span>${!shown && lines.about === item.id
              ? html` <span class="bulletin-chosen" part="bulletin-chosen">${check('')}${say(view, aboutOf(item))}</span>`
              : nothing}</span
          >${shown ? up('bulletin-chevron') : down('bulletin-chevron')}
        </button>
        <div id=${`bulletin-${item.id}`} class="bulletin-more" ?hidden=${!shown}>
          ${shown ? [item.updates[0] === undefined ? nothing : html`<p class="bulletin-text" part="bulletin-text">${item.updates[0].text}</p>`, renderAbout(view, item, lines)] : nothing}
        </div>
      </div>`;
    })}
  </section>`;
}

const aboutOf = (item: CustomerBulletin): 'about' | 'aboutMaintenance' => (isMaintenance(item) ? 'aboutMaintenance' : 'about');

/** «Escribo por este problema»: about one at most, and never ticked by itself. It says that they are answered all the same. */
function renderAbout(view: View, item: CustomerBulletin, { about, choose }: FormLines): TemplateResult {
  const note = `bulletin-${item.id}-about`;
  return html`<div class="bulletin-about">
    <label part="bulletin-about"
      ><input
        type="checkbox"
        aria-describedby=${note}
        .checked=${live(about === item.id)}
        @change=${(event: Event) => choose((event.target as HTMLInputElement).checked ? item.id : undefined)}
      />${say(view, aboutOf(item))}</label
    >
    <p id=${note} class="bulletin-row-meta" part="bulletin-about-text">${say(view, `${aboutOf(item)}Text`)}</p>
  </div>`;
}

/**
 * The detail (17A): since when, or when it is, what it affects and every update, newest first. Inside the launcher its header names the view and holds Back (`headed`). Without
 * `affecting` the incident is no longer among the customer's, and takes no «Me pasa lo mismo»; nor does a resolved one, or a maintenance.
 */
export function renderBulletinDetail(
  view: View,
  item: CustomerBulletin,
  headed: boolean,
  actions: { readonly back: () => void; readonly request: () => void; readonly affecting: Affecting | undefined },
): TemplateResult {
  const affecting = isMaintenance(item) || item.closedAt !== null ? undefined : actions.affecting;
  const when = isMaintenance(item) ? windowOf(view, item.schedule) : at(view, item.startedAt ?? item.publishedAt, { today: 'since', one: 'sinceOne', day: 'sinceDay' });
  return html`<div class="bulletin-detail" part="bulletin-detail">
    ${headed
      ? nothing
      : html`<div class="bulletin-top">
          <button type="button" class="quiet bulletin-back" part="bulletin-back" @click=${actions.back}>${back('')}${translate(view.language, 'launcher.back')}</button>
          <h2>${say(view, 'status')}</h2>
        </div>`}
    <p class="bulletin-head">${renderImpact(view, item)}<span class="bulletin-stage" part="bulletin-since">${when}</span></p>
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
      ${affecting === undefined
        ? nothing
        : item.affected
          ? renderNoted(view, item)
          : html`${renderAffected(view, item, affecting, 'action')}${renderAffectedError(view, item, affecting)}`}
      <button type="button" class="secondary" part="bulletin-request" @click=${actions.request}>${say(view, 'request')}</button>
    </div>
  </div>`;
}

/** The styles of the above, with the tints. A function, so only the elements that show them carry them. */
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
      padding: var(--_space-3) var(--_space-4);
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
    .bulletin-noted .state-icon,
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
    .bulletin-actions {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0 var(--_space-4);
      margin-top: var(--_space-2);
    }
    .bulletin-noted {
      display: flex;
      gap: var(--_space-2);
      justify-self: stretch;
      margin-top: var(--_space-2);
      padding-top: var(--_space-3);
      border-top: 1px solid color-mix(in srgb, var(--_warn-line) 45%, var(--_warn-tint));
    }
    .bulletin-foot .bulletin-noted {
      border-top-color: var(--_line);
    }
    .bulletin-noted strong {
      display: block;
    }
    .bulletin-noted:focus:not(:focus-visible) {
      outline: none;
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
    .bulletin-chosen {
      display: flex;
      align-items: center;
      gap: var(--_space-1);
      font-size: 0.8125rem;
      font-weight: 700;
    }
    .bulletin-chosen svg {
      flex: none;
      width: 1rem;
      height: 1rem;
    }
    .bulletin-more:not([hidden]) {
      padding: 0 var(--_space-3) var(--_space-3);
    }
    .bulletin-about {
      margin-top: var(--_space-3);
      border-top: 1px solid color-mix(in srgb, var(--_warn-line) 45%, var(--_warn-tint));
    }
    .bulletin-about label {
      display: flex;
      align-items: center;
      gap: var(--_space-3);
      min-height: var(--_tap);
      font-weight: 700;
      cursor: pointer;
    }
    .bulletin-about input {
      flex: none;
      width: 1.25rem;
      height: 1.25rem;
      margin: 0;
    }
    .bulletin-maintenance,
    .impact[data-impact='maintenance'] {
      border-color: var(--_line);
      background: var(--_card);
    }
    .impact[data-impact='maintenance'] {
      border-color: var(--_edge);
    }
    .bulletin-maintenance .bulletin-row-meta,
    .bulletin-maintenance .state-icon,
    .impact[data-impact='maintenance'] .state-icon {
      color: var(--_muted);
    }
    .bulletin-maintenance .bulletin-about {
      border-top-color: var(--_line);
    }
    .bulletin-resolved .bulletin-about {
      border-top-color: color-mix(in srgb, var(--_calm-line) 45%, var(--_calm-tint));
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
      gap: var(--_space-2);
      margin-top: auto;
      padding-block: var(--_space-3) var(--_space-4);
    }
  `,
];
