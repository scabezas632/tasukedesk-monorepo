import { escapeHtml } from '../../../shared/infrastructure/http/escape-html.js';
import { logoOf, renderPublicPage } from '../../../shared/infrastructure/http/public-page.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../../shared/kernel/public-page-appearance.js';
import { PublicPageHeader } from '../../../shared/kernel/public-page-options.js';
import type { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';
import type { ShownStatusPage } from '../../application/get-status-page.js';
import type { StatusPageBulletin, StatusPageContent, StatusPageSystem } from '../../application/status-page-content.js';
import type { BulletinStage } from '../../domain/bulletin.js';
import type { ComponentState } from '../../domain/component-state.js';
import { capitalized, elapsedWords, statusPageTimes } from './status-page-times.js';
import type { StatusPageTimes } from './status-page-times.js';
import { statusPageCopyOf } from './status-page.copy.js';
import type { StatusPageCopy } from './status-page.copy.js';
import { STATUS_PAGE_STYLES, statusPageColors } from './status-page.styles.js';

const glyph = (path: string): string => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
const CHECK = glyph('M5 12.5l4.5 4.5L19 7');
const WRENCH = glyph('M20 7.5a4.5 4.5 0 0 1-6 4.2L7.5 18.2a1.9 1.9 0 0 1-2.7-2.7L11.3 9A4.5 4.5 0 0 1 17 3.3L14.2 6.1l2.7 2.7 2.8-2.8c.2.5.3 1 .3 1.5z');
const CALENDAR = glyph('M5 6h14a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1z M4 10h16 M8 4v4 M16 4v4');
const CHEVRON = glyph('M6 9l6 6 6-6');
const LINK = glyph('M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1 M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1');
const CLOCK = glyph('M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16z M12 8v4.5l3 2');

const STATES: Readonly<Record<ComponentState, { readonly tone: string; readonly icon: string }>> = {
  OPERATIONAL: { tone: 'is-well', icon: CHECK },
  MAINTENANCE: { tone: 'is-maintenance', icon: WRENCH },
  DEGRADED: { tone: 'is-degraded', icon: glyph('M12 4L3 19.5h18z M12 10v4.5 M12 17h.01') },
  DOWN: { tone: 'is-down', icon: glyph('M8.7 4h6.6L20 8.7v6.6L15.3 20H8.7L4 15.3V8.7z M9.5 9.5l5 5 M14.5 9.5l-5 5') },
};

const STAGE_ICONS: Readonly<Record<BulletinStage, string>> = {
  INVESTIGATING: glyph('M11 5a6 6 0 1 0 0 12 6 6 0 0 0 0-12z M20 20l-4.2-4.2'),
  IDENTIFIED: glyph('M9 17c0-2-3-3.5-3-7a6 6 0 0 1 12 0c0 3.5-3 5-3 7z M9.5 20.5h5'),
  MONITORING: glyph('M3 12c2-4 5.3-6 9-6s7 2 9 6c-2 4-5.3 6-9 6s-7-2-9-6z M12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z'),
  RESOLVED: CHECK,
  SCHEDULED: CALENDAR,
  IN_PROGRESS: WRENCH,
  FINISHED: CHECK,
};

/** What every part of a page is written with. */
interface Voice {
  readonly copy: StatusPageCopy;
  readonly times: StatusPageTimes;
  readonly names: Intl.ListFormat;
  readonly now: Date;
}

type Component = StatusPageBulletin['components'][number];
/** ADR-0173 §4: with whose it is only in a page of several systems. */
const nameOf = ({ systemName, name }: Pick<Component, 'systemName' | 'name'>): string => (systemName === null ? name : `${systemName} · ${name}`);

/**
 * ADR-0173 §8: a public status page as HTML, whole without a script: what happens now or that nothing was reported, the maintenances to come, how each component is and the last 90 days, in the look
 * that the organization chose for its public pages. Every text that somebody wrote is escaped. `url` is where it answers, which only its shared link says: without it, there is nothing to share.
 */
export function renderStatusPage({ locale, content, appearance, now }: ShownStatusPage, url?: string): string {
  const copy = statusPageCopyOf(locale);
  const voice: Voice = { copy, times: statusPageTimes(locale, appearance.timeZone, now), names: new Intl.ListFormat(locale), now };
  const title = copy.title(content.name);
  const { light, dark } = appearance.logo;
  const parts = [
    topOf(title, appearance, voice),
    ...(content.open.length === 0 ? [answerOf(voice)] : content.open.map((bulletin) => openOne(bulletin, voice))),
    ...content.scheduled.map((bulletin) => planOf(bulletin, voice)),
    ...content.systems.map((system, index) => componentsOf(system, content, index, voice)),
    pastOf(content, voice),
  ];
  const preview = url === undefined ? {} : { preview: { title, description: copy.description, url, siteName: null, image: light ?? dark } };
  return renderPublicPage({ locale, title, productName: '', appearance, open: true, styles: STATUS_PAGE_STYLES, colors: statusPageColors, ...preview }, parts.join('\n  '));
}

/** What is said in the place of a page. In the look of every organization, since it does not say whose it would be. */
const renderInstead = (locale: CustomerLanguage, mark: string, title: string, text: string): string =>
  renderPublicPage(
    { locale, title, productName: '', appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE, open: true, styles: STATUS_PAGE_STYLES, colors: statusPageColors },
    `<section class="card gone"><span class="mark">${mark}</span><div><h1>${escapeHtml(title)}</h1><p>${escapeHtml(text)}</p></div></section>`,
  );

/** The same for a page that is off, one that never was and what is no address: neither whose it would be nor why it does not answer. */
export function renderUnavailableStatusPage(locale: CustomerLanguage): string {
  const { unavailable, unavailableText } = statusPageCopyOf(locale);
  return renderInstead(locale, LINK, unavailable, unavailableText);
}

/** The same for a fault and for too many openings: the link may be a good one, and how the service is was not read. */
export function renderFailedStatusPage(locale: CustomerLanguage): string {
  const { failed, failedText } = statusPageCopyOf(locale);
  return renderInstead(locale, CLOCK, failed, failedText);
}

/** Whose page it is and when it was read. The logo keeps the background that it was chosen for: that of the header, or that of a card. */
function topOf(title: string, appearance: PublicPageAppearance, { copy, times, now }: Voice): string {
  const image = appearance.header === PublicPageHeader.NAME ? '' : logoOf(appearance, '');
  const logo = image === '' ? '' : `<span class="logo${appearance.header === PublicPageHeader.BAND ? ' on-header' : ''}">${image}</span>`;
  const [wide, narrow] = copy.readToday;
  const read = `<span class="wide">${escapeHtml(wide)}</span><span class="narrow">${escapeHtml(narrow)}</span> ${escapeHtml(`${copy.atHour(times.clock(now))}, ${times.zone}`)}`;
  return `<div class="top">
    <div class="whose">${logo}<h1>${escapeHtml(title)}</h1></div>
    <div class="read"><p>${read}</p><a href="">${escapeHtml(copy.refresh)}</a></div>
  </div>`;
}

const answerOf = ({ copy }: Voice): string => `<section class="card answer"><span class="mark">${CHECK}</span><div><h2>${escapeHtml(copy.calm)}</h2><p>${escapeHtml(copy.calmText)}</p></div></section>`;

/** The hour of something that happens now, with its day when it is not today. */
const hourOf = (at: Date, { times, now }: Voice): readonly [clock: string, day?: string] => (times.sameDay(at, now) ? [times.clock(at)] : [times.clock(at), times.day(at)]);

/** «**Ingreso** no funciona»: all of the ones that are the same way in one sentence. */
function howTheyAre(state: Exclude<ComponentState, 'OPERATIONAL'>, components: readonly Component[], { copy, names }: Voice): readonly string[] {
  if (components.length === 0) return [];
  const said = names.formatToParts(components.map(nameOf)).map(({ type, value }) => (type === 'element' ? `<strong>${escapeHtml(value)}</strong>` : escapeHtml(value)));
  return [`${said.join('')} ${escapeHtml(copy.are[state][components.length === 1 ? 'one' : 'many'])}`];
}

/** What happens now, whole: nobody who comes from the link has to open anything. */
function openOne(bulletin: StatusPageBulletin, voice: Voice): string {
  const { kind, title, components, startedAt, schedule, updates } = bulletin;
  const { copy, now } = voice;
  const since = startedAt ?? updates.at(-1)?.at;
  const began = since === undefined ? [] : [escapeHtml(copy.since(...hourOf(since, voice)))];
  const [down, degraded] = (['DOWN', 'DEGRADED'] as const).map((impact) => components.filter((component) => component.impact === impact));
  const [tone, said] =
    kind === 'INCIDENT'
      ? [down?.length === 0 ? STATES.DEGRADED : STATES.DOWN, [...howTheyAre('DOWN', down ?? [], voice), ...howTheyAre('DEGRADED', degraded ?? [], voice), ...began]]
      : [STATES.MAINTENANCE, [...howTheyAre('MAINTENANCE', components, voice), ...(schedule !== null && schedule.endsAt > now ? [escapeHtml(copy.until(...hourOf(schedule.endsAt, voice)))] : began)]];
  return `<section class="card open-one ${tone.tone}">
    <div class="now"><span class="mark">${tone.icon}</span><div><h2>${escapeHtml(title)}</h2><p>${said.join(' · ')}</p></div></div>
    ${toldOf(updates, now, voice)}
  </section>`;
}

/** What was told, the newest first. An update says its day when it is not `day`, which is already said. */
function toldOf(updates: StatusPageBulletin['updates'], day: Date, { copy, times }: Voice): string {
  const items = updates.map(({ stage, text, at, edited }) => {
    const clock = times.sameDay(at, day) ? '' : `<span>${escapeHtml(times.shortDay(at))}</span> `;
    const mark = edited ? `<span>${escapeHtml(copy.edited)}</span>` : '';
    return `<li><time datetime="${at.toISOString()}">${clock}${escapeHtml(times.clock(at))}</time><span class="stage"><span class="dot">${STAGE_ICONS[stage]}</span></span><div><div class="named"><strong>${escapeHtml(copy.stages[stage])}</strong> ${mark}</div><p>${escapeHtml(text)}</p></div></li>`;
  });
  return `<ol class="told">\n      ${items.join('\n      ')}\n    </ol>`;
}

/** A maintenance to come, its day first. */
function planOf({ title, components, schedule, updates }: StatusPageBulletin, voice: Voice): string {
  const { copy, times, names, now } = voice;
  const affected = names.format(components.map(nameOf));
  const [leaf, hours] = schedule === null ? ['', affected] : [leafOf(schedule.startsAt, times), `${windowOf(schedule, voice)} · ${affected}`];
  const [last] = updates;
  const told = updates.length === 1 && last !== undefined ? `<p class="text">${escapeHtml(last.text)}</p>` : toldOf(updates, now, voice);
  return `<section class="card plan">
    ${leaf}
    <div><p class="label">${CALENDAR}${escapeHtml(copy.planned)}</p><h2>${escapeHtml(title)}</h2><p class="hours">${escapeHtml(hours)}</p></div>
    ${told}
  </section>`;
}

function leafOf(at: Date, times: StatusPageTimes): string {
  const { month, day, weekday } = times.leaf(at);
  return `<time class="leaf" datetime="${at.toISOString()}"><span class="month">${escapeHtml(month)}</span> <span class="day">${escapeHtml(day)}</span> <span class="weekday">${escapeHtml(weekday)}</span></time>`;
}

const windowOf = ({ startsAt, endsAt }: NonNullable<StatusPageBulletin['schedule']>, { copy, times }: Voice): string =>
  copy.window(times.clock(startsAt), times.clock(endsAt), ...(times.sameDay(startsAt, endsAt) ? [] : [times.day(endsAt)]));

const stateWords = (state: ComponentState, icon: string, { copy }: Voice): string => `<span class="state ${STATES[state].tone}">${icon}${escapeHtml(copy.states[state])}</span>`;

/** The components of one system. The page of a system says «Componentes», since its title already names it, as the general one does when it shows no system at all. */
function componentsOf({ name, components }: StatusPageSystem, page: StatusPageContent, index: number, voice: Voice): string {
  const { copy } = voice;
  const alone = page.name !== null || (name === null && page.systems.length === 1);
  const heading = alone ? `<h2>${escapeHtml(copy.components)}</h2>` : name === null ? `<h2 class="unseen">${escapeHtml(copy.others)}</h2>` : `<h2>${escapeHtml(name)}</h2>`;
  const rows = components.map(({ name: component, state }) => `<li><span class="name">${escapeHtml(component)}</span> ${stateWords(state, STATES[state].icon, voice)}</li>`);
  const note = index === page.systems.length - 1 ? `\n    <p class="note">${escapeHtml(copy.footnote)}</p>` : '';
  return `<section class="card list${!alone && name === null ? ' untitled' : ''}">
    ${heading}
    <ul>\n      ${rows.join('\n      ')}\n    </ul>${note}
  </section>`;
}

/** The day that something over is told in: the one it began, or the one somebody closed it when it never did. */
const dayOf = ({ startedAt, closedAt, updates }: StatusPageBulletin): Date | undefined => startedAt ?? closedAt ?? updates[0]?.at;

function pastOf(content: StatusPageContent, voice: Voice): string {
  const { copy } = voice;
  const [bars, list, count] = [barsOf(content, voice), listOf(content, voice), content.past.length];
  const below = bars === '' || count === 0 ? list : `<details class="all"><summary>${escapeHtml(copy.seeAll(count))}${CHEVRON}</summary>\n    ${list}</details>`;
  return `<section class="card past">
    <h2>${escapeHtml(copy.past)}</h2>
    ${bars}${below}
  </section>`;
}

/** Every component with its bars, and what they mean: only in the pages of an organization that chose them. */
function barsOf({ systems }: StatusPageContent, voice: Voice): string {
  const { copy } = voice;
  const rows = systems.flatMap((system) =>
    system.components.flatMap(({ name, state, days }) => {
      if (days === undefined) return [];
      const whose = nameOf({ name, systemName: systems.length > 1 ? system.name : null });
      return [`<li><div><span class="name">${escapeHtml(whose)}</span> ${stateWords(state, state === 'OPERATIONAL' ? '' : STATES[state].icon, voice)}</div>${daysOf(whose, days, voice)}</li>`];
    }),
  );
  if (rows.length === 0) return '';
  const [first, last] = copy.ends;
  const key = (['OPERATIONAL', 'MAINTENANCE', 'DEGRADED', 'DOWN'] as const).map((state) => `<li class="${STATES[state].tone}">${escapeHtml(copy.days[state])}</li>`);
  return `<ul class="bars">\n      ${rows.join('\n      ')}\n    </ul>
    <p class="ends"><span>${escapeHtml(first)}</span> <span>${escapeHtml(last)}</span></p>
    <ul class="key">${key.join(' ')}</ul>
    `;
}

/** A bar of 5 by 30 and the way to the next one, 7 on. Its stroke of 3 is part of it, and rounds its corners. */
const BAR = 'h2v27h-2zm7 0';

/** A bar for each day of a component, the oldest first. Those in a row that were alike are drawn at once, which keeps the page light. */
function daysOf(component: string, days: readonly ComponentState[], { copy, times }: Voice): string {
  const runs = days.flatMap((state, from) => {
    if (days[from - 1] === state) return [];
    const next = days.findIndex((other, index) => index > from && other !== state);
    return [{ state, from, to: (next === -1 ? days.length : next) - 1 }];
  });
  const dayAt = (index: number): string => times.daysAgo(days.length - 1 - index);
  const drawn = runs.map(({ state, from, to }) => ({
    path: `<path class="${STATES[state].tone}" d="M${String(from * 7 + 1.5)} 1.5${BAR.repeat(to - from + 1)}"`,
    title: state === 'OPERATIONAL' ? [] : [`${copy.dayRun(dayAt(from), ...(to === from ? [] : [dayAt(to)]))}: ${copy.days[state]}`],
  }));
  const label = copy.bars(component, drawn.flatMap(({ title }) => title));
  const paths = drawn.map(({ path, title: [title] }) => (title === undefined ? `${path}/>` : `${path}><title>${escapeHtml(title)}</title></path>`));
  return `<svg class="days" viewBox="0 0 628 30" preserveAspectRatio="none" role="img" aria-label="${escapeHtml(label)}">${paths.join('')}</svg>`;
}

/** What is over, by months. */
function listOf({ open, scheduled, past }: StatusPageContent, voice: Voice): string {
  const { copy, times } = voice;
  const months = new Map<string, string[]>();
  for (const bulletin of past) {
    const day = dayOf(bulletin);
    if (day === undefined) continue;
    const month = times.month(day);
    months.set(month, [...(months.get(month) ?? []), pastOne(bulletin, day, voice)]);
  }
  const groups = [...months].map(([month, rows]) => `<div><h3>${escapeHtml(month)}</h3>\n    ${rows.join('\n    ')}</div>`);
  const end = open.length + scheduled.length + past.length === 0 ? copy.nothing : copy.nothingElse;
  return [...groups, `<p class="end">${escapeHtml(end)}</p>`].join('\n    ');
}

function pastOne({ kind, title, components, startedAt, closedAt, updates }: StatusPageBulletin, day: Date, voice: Voice): string {
  const { copy, times, names } = voice;
  const what = escapeHtml(`${copy.kinds[kind]} · ${names.format(components.map(nameOf))}`);
  const took = startedAt === null || closedAt === null ? '' : ` <span class="took">${escapeHtml(elapsedWords(closedAt.getTime() - startedAt.getTime()))}</span>`;
  const when =
    startedAt === null || closedAt === null
      ? copy.on(times.weekday(day), times.clock(day))
      : copy.during(times.weekday(startedAt), times.clock(startedAt), times.clock(closedAt), ...(times.sameDay(startedAt, closedAt) ? [] : [times.weekday(closedAt)]));
  return `<details><summary><span class="day">${escapeHtml(times.shortDay(day))}</span> <span class="what">${escapeHtml(title)} <span class="kind">${what}</span></span>${took}${CHEVRON}</summary>
      <div class="opened"><p class="kind narrow">${what}</p><p class="when">${escapeHtml(capitalized(when))}</p>${toldOf(updates, day, voice)}</div></details>`;
}
