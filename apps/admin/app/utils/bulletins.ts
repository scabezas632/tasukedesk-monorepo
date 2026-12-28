import type { AgentMe, Bulletin, BulletinAudience, BulletinSchedule, BulletinSummary, CreateBulletinRequest, DescribeBulletinRequest, ServiceCatalog } from '@tasuke/sdk';
import type { IconName } from '../components/ui/icons';
import { dayAfter, dayOf, startOfDay } from './date-range';
import { formatDate, formatDateTime, UNKNOWN_DATE } from './format';
import { onPublicPage, widgetKey } from './service-catalog';

/** The bulletins of Shirase (ADR-0173 §2, §3, §9) as the panel reads and asks them. The API decides; nothing here mounts anything. */
export type BulletinKind = BulletinSummary['kind'];
export type BulletinStage = BulletinSummary['stage'];
export type ComponentImpact = NonNullable<BulletinSummary['components'][number]['impact']>;
export type ComponentState = ServiceCatalog['groups'][number]['state'];
/** What a published bulletin is changed for: one dialog, and a button by each. */
export type BulletinPart = 'components' | 'window' | 'companies';

/** The page of a bulletin in the panel, for every link that opens one. */
export const bulletinPath = (bulletinId: string): string => `/shirase/bulletins/${encodeURIComponent(bulletinId)}`;
export const CLOSED_PATH = '/shirase/bulletins/closed';
/** The discarded drafts are a tab of the page of the closed ones, which its address names. */
export const DISCARDED_TAB = 'discarded';
export const DISCARDED_PATH = `${CLOSED_PATH}?tab=${DISCARDED_TAB}`;

/** ADR-0173 §9: publishing, updating, correcting and closing are of the Publicador and of the administrator of the organization. The API says the same; this only hides what it refuses. */
export const mayPublish = (agent: AgentMe | undefined): boolean => agent !== undefined && (agent.platformAdmin || agent.bulletinPublisher === true);

/** A draft reaches nobody: who publishes writes one, and any role in Desk above the Lector. */
export const mayDraft = (agent: AgentMe | undefined): boolean => mayPublish(agent) || (agent?.memberships.some((membership) => membership.role !== 'VIEWER') ?? false);

/** Of each kind, in the usual order, which nothing imposes. The last one closes it. */
export const STAGES = {
  INCIDENT: ['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED'],
  MAINTENANCE: ['SCHEDULED', 'IN_PROGRESS', 'FINISHED'],
} as const satisfies Readonly<Record<BulletinKind, readonly BulletinStage[]>>;
export const closesBulletin = (stage: BulletinStage): boolean => stage === 'RESOLVED' || stage === 'FINISHED';
export const STAGE_ICONS: Readonly<Record<BulletinStage, IconName>> = {
  INVESTIGATING: 'search',
  IDENTIFIED: 'lightbulb',
  MONITORING: 'eye',
  RESOLVED: 'check',
  SCHEDULED: 'calendar',
  IN_PROGRESS: 'wrench',
  FINISHED: 'check',
};
export const STATE_ICONS: Readonly<Record<ComponentState, IconName>> = { OPERATIONAL: 'check', MAINTENANCE: 'wrench', DEGRADED: 'triangle-alert', DOWN: 'octagon-x' };

/** The mark of a bulletin as a whole: the worst impact of an open incident, the wrench of a maintenance, the check once closed. */
export const bulletinIcon = ({ kind, closedAt, components }: Pick<Bulletin, 'kind' | 'closedAt' | 'components'>): IconName => {
  if (closedAt !== null) return 'check';
  return kind === 'MAINTENANCE' ? 'wrench' : STATE_ICONS[worstImpact(components) ?? 'DEGRADED'];
};

/** Since when a bulletin is about its tickets: an incident since it started, a maintenance since its customers see it. */
export const bulletinSince = ({ kind, startedAt, schedule, publishedAt }: Pick<BulletinSummary, 'kind' | 'startedAt' | 'schedule' | 'publishedAt'>): string | null =>
  (kind === 'INCIDENT' ? startedAt : (schedule?.visibleFrom ?? null)) ?? publishedAt;

/** «23 personas afectadas, 7 tickets vinculados» or, where there is little room (`short`), «23 personas, 7 tickets»: what is counted of a bulletin, each only when there is one. */
export function countedWords(
  { affectedCount, linkedTicketCount }: Pick<BulletinSummary, 'affectedCount' | 'linkedTicketCount'>,
  t: (key: string, named: Record<string, unknown>, choice: number) => string,
  words: 'count' | 'short' = 'count',
): string {
  const said = (key: string, count: number | null): string => (count ? t(key, { count }, count) : '');
  return [said(`shirase.bulletins.affected.${words}`, affectedCount), said(`shirase.bulletins.linked.${words}`, linkedTicketCount)].filter(Boolean).join(', ');
}

export const BULLETIN_TITLE_MAX = 150;
export const BULLETIN_TEXT_MAX = 2000;

/** `undefined` without components, and in a maintenance, which says no impact. */
export function worstImpact(components: readonly { readonly impact: ComponentImpact | null }[]): ComponentImpact | undefined {
  return (['DOWN', 'DEGRADED'] as const).find((impact) => components.some((component) => component.impact === impact));
}

/** «Grupo · Componente, Componente», one group after another; the ones without a group go by themselves. */
export function affectedLine(components: readonly { readonly name: string; readonly groupName: string | null }[]): string {
  const groups = new Map<string | null, string[]>();
  for (const { name, groupName } of components) groups.set(groupName, [...(groups.get(groupName) ?? []), name]);
  return [...groups].map(([group, names]) => (group === null ? names.join(', ') : `${group} · ${names.join(', ')}`)).join('; ');
}

/** «1 h 40 min», the same letters in both languages of the panel; from a day on, days and hours. */
export function elapsedWords(milliseconds: number): string {
  const minutes = Math.max(0, Math.floor(milliseconds / 60_000));
  const hours = Math.floor(minutes / 60);
  const parts: [number, string][] = hours >= 24 ? [[Math.floor(hours / 24), 'd'], [hours % 24, 'h']] : [[hours, 'h'], [minutes % 60, 'min']];
  const said = parts.filter(([count]) => count > 0).map(([count, unit]) => `${String(count)} ${unit}`);
  return said.length > 0 ? said.join(' ') : '0 min';
}

const SILENCE_MINUTES = 30;

/** The minutes an open incident has gone without news, once they are 30 or more. */
export function silentMinutes(lastAt: string, now: number): number | undefined {
  const minutes = Math.floor((now - Date.parse(lastAt)) / 60_000);
  return minutes >= SILENCE_MINUTES ? minutes : undefined;
}

/** The time alone when the moment is today («09:12»), else undefined. */
export function timeToday(iso: string, now: number, locale: string): string | undefined {
  const written = formatDateTime(iso, locale);
  return written !== UNKNOWN_DATE && formatDate(iso, locale) === formatDate(new Date(now).toISOString(), locale) ? written.slice(-5) : undefined;
}

/** The time when today, else the date and the time. */
export const momentWords = (iso: string, now: number, locale: string): string => timeToday(iso, now, locale) ?? formatDateTime(iso, locale);

type Translate = (key: string, named: Record<string, unknown>) => string;

/** «hace 4 min», and «hace un momento» within the first minute. */
export const agoWords = (iso: string, now: number, t: Translate): string => {
  const since = now - Date.parse(iso);
  return since < 60_000 ? t('shirase.monitoring.moment.justNow', {}) : t('shirase.monitoring.moment.ago', { elapsed: elapsedWords(since) });
};

/** «Desde las 09:12, hace 4 min», with the date when it was another day. */
export function sinceWords(iso: string, { t, locale, now }: { readonly t: Translate; readonly locale: string; readonly now: number }): string {
  const ago = agoWords(iso, now, t);
  const time = timeToday(iso, now, locale);
  return time === undefined ? t('shirase.bulletins.sinceDate', { date: momentWords(iso, now, locale), ago }) : t('shirase.bulletins.sinceTime', { time, ago });
}

export interface GroupCard {
  readonly id: string;
  /** None for the card of the components without a group. */
  readonly name: string | undefined;
  readonly state: ComponentState;
  /** How many open incidents name it. */
  readonly open: number;
  /** The open maintenance to tell of it: the one in progress, else the first to come. */
  readonly maintenance: BulletinSummary | undefined;
}

const worstState = (states: readonly ComponentState[]): ComponentState => (['DOWN', 'DEGRADED', 'MAINTENANCE'] as const).find((state) => states.includes(state)) ?? 'OPERATIONAL';

/** The maintenances of a list, the one that starts first before the others. */
export const maintenancesOf = (bulletins: readonly BulletinSummary[]): BulletinSummary[] =>
  bulletins.filter((bulletin) => bulletin.kind === 'MAINTENANCE').sort((a, b) => Date.parse(a.schedule?.startsAt ?? '') - Date.parse(b.schedule?.startsAt ?? ''));

/** One card per group of components, and one for those without a group, with what is open about each. */
export function groupCards(catalog: ServiceCatalog, open: readonly BulletinSummary[]): GroupCard[] {
  const about = (components: readonly { readonly id: string }[]): Pick<GroupCard, 'open' | 'maintenance'> => {
    const named = open.filter((bulletin) => bulletin.components.some(({ id }) => components.some((component) => component.id === id)));
    const maintenances = maintenancesOf(named);
    return { open: named.length - maintenances.length, maintenance: maintenances.find(({ stage }) => stage === 'IN_PROGRESS') ?? maintenances[0] };
  };
  const cards: GroupCard[] = catalog.groups.map((group) => ({ id: group.id, name: group.name, state: group.state, ...about(group.components) }));
  if (catalog.components.length > 0) cards.push({ id: 'ungrouped', name: undefined, state: worstState(catalog.components.map((c) => c.state)), ...about(catalog.components) });
  return cards;
}

export interface CatalogEntry {
  readonly id: string;
  readonly name: string;
  readonly groupId: string | null;
  readonly groupName: string | null;
  readonly visibility: ServiceCatalog['components'][number]['visibility'];
}

/** A component of the catalog with what an incident needs of it: its group and where it is seen (its own visibility, or its group's). */
export function catalogEntries(catalog: ServiceCatalog): CatalogEntry[] {
  return [
    ...catalog.groups.flatMap((group) => group.components.map(({ id, name }) => ({ id, name, groupId: group.id, groupName: group.name, visibility: group.visibility }))),
    ...catalog.components.map(({ id, name, visibility }) => ({ id, name, groupId: null, groupName: null, visibility })),
  ];
}

/** A component with its group in front («iBuilder · Ingreso»): how it is named wherever its group is not beside it. */
export const componentLabel = ({ name, groupName }: { readonly name: string; readonly groupName: string | null }): string => (groupName === null ? name : `${groupName} · ${name}`);

export interface PreviewWidget {
  readonly key: string;
  readonly name: string;
  /** The named components it shows: with none, its customers do not see the incident. */
  readonly componentIds: readonly string[];
  /** ADR-0173 §4: a widget that shows more than one group names the group beside the component. */
  readonly multiGroup: boolean;
}

export function previewWidgets(catalog: ServiceCatalog, componentIds: readonly string[]): PreviewWidget[] {
  const entries = catalogEntries(catalog);
  return catalog.widgets.map((widget) => {
    const key = widgetKey(widget);
    const shown = entries.filter((entry) => entry.visibility.kind === 'ALL' || entry.visibility.widgets.some((ref) => widgetKey(ref) === key));
    return {
      key,
      name: widget.name,
      componentIds: componentIds.filter((id) => shown.some((entry) => entry.id === id)),
      multiGroup: new Set(shown.flatMap((entry) => (entry.groupId === null ? [] : [entry.groupId]))).size > 1,
    };
  });
}

/** ADR-0173 §3: every customer reads the same text, so components of different systems deserve a word of care. */
export function spansGroups(catalog: ServiceCatalog, componentIds: readonly string[]): boolean {
  return new Set(catalogEntries(catalog).filter((entry) => componentIds.includes(entry.id)).map((entry) => entry.groupId)).size > 1;
}

/** ADR-0173 §8: whether a public page would tell it: one that is on and names a component of it, unless it is for some companies. */
export const onStatusPage = (catalog: ServiceCatalog, { components, companyIds }: Pick<DraftForm, 'components' | 'companyIds'>): boolean =>
  companyIds === null && catalogEntries(catalog).some(({ id, groupId }) => onPublicPage(catalog, groupId) && components.some(({ componentId }) => componentId === id));

/** When a maintenance is, as its form asks it: `YYYY-MM-DD` and `HH:mm`, in the zone the panel shows dates in. */
export interface MaintenanceWindow {
  day: string;
  from: string;
  /** The first time the clock shows it after `from`, of the next day when it is not later, unless `endDay` says which day. */
  to: string;
  /** The other day it ends on; `null`: it does not say one. */
  endDay: string | null;
  /** The day its customers see it from; `null`: since it is published. Empty, as any other of these: chosen but not said yet. */
  seenDay: string | null;
}

export interface DraftForm {
  kind: BulletinKind;
  title: string;
  text: string;
  /** The impact is of an incident only; `null`: nobody said it yet, as in what an alert brought. */
  components: { componentId: string; impact: ComponentImpact | null }[];
  /** The companies it is for; `null`: every one. With none it is a draft to finish. */
  companyIds: string[] | null;
  /** Of an incident. */
  stage: Exclude<(typeof STAGES)['INCIDENT'][number], 'RESOLVED'>;
  /** When an incident started, written as in the window; either empty: the draft does not say it. */
  day: string;
  time: string;
  /** Of a maintenance. */
  window: MaintenanceWindow;
}

const clockOf = (instant: number, timeZone: string): string => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23', timeZone }).format(new Date(instant));
const minutesOf = (time: string): number => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

/** The instant of a day and a time in a zone; `null` when either is missing or is not one. */
export function instantOf(day: string, time: string, timeZone: string): string | null {
  const start = startOfDay(day, timeZone);
  if (start === undefined || !/^\d{2}:\d{2}$/.test(time)) return null;
  const guess = start + minutesOf(time) * 60_000;
  // A day that changes its clocks is not 24 hours long: what the clock shows is put right by the difference.
  const off = (minutesOf(time) - minutesOf(clockOf(guess, timeZone))) * 60_000;
  return new Date(Math.abs(off) <= 3 * 3_600_000 ? guess + off : guess).toISOString();
}

export const companyAudience = (companyIds: readonly string[] | null): BulletinAudience => (companyIds === null ? { kind: 'ALL' } : { kind: 'SOME', companyIds: [...companyIds] });

const NAMED_COMPANIES = 3;

/** «Constructora Norte, Edificios Sur y 4 más»: by name while they are few. `more` says how many are left. */
export function companyNames(companies: readonly { readonly name: string }[], more: (count: number) => string, locale: string): string {
  const names = companies.map(({ name }) => name);
  const said = names.length <= NAMED_COMPANIES ? names : [...names.slice(0, NAMED_COMPANIES - 1), more(names.length - NAMED_COMPANIES + 1)];
  return new Intl.ListFormat(locale, { type: 'conjunction' }).format(said);
}

/** «Solo 3 empresas»; `undefined` for one of every company. A draft may not say which ones yet. */
export function onlyCompanies(count: number | null, t: (key: string, named: Record<string, unknown>, choice: number) => string): string | undefined {
  if (count === null) return undefined;
  return t(`shirase.bulletins.companies.${count === 0 ? 'some' : 'count'}`, { count }, count);
}

export const companyIdsOf = ({ companies }: Pick<Bulletin, 'companies'>): string[] | null => companies?.map((company) => company.id) ?? null;

/** The day and the time of an instant in a zone, as the inputs write them; empty without one. */
const written = (iso: string | null | undefined, timeZone: string): { day: string; time: string } =>
  iso === null || iso === undefined ? { day: '', time: '' } : { day: dayOf(Date.parse(iso), timeZone), time: clockOf(Date.parse(iso), timeZone) };

export function scheduleOf({ day, from, to, endDay, seenDay }: MaintenanceWindow, timeZone: string): BulletinSchedule {
  const startsAt = instantOf(day, from, timeZone);
  const nextDay = startsAt !== null && endDay === null && to <= from;
  return { startsAt, endsAt: instantOf(nextDay ? dayAfter(day) : (endDay ?? day), to, timeZone), visibleFrom: seenDay === null ? null : instantOf(seenDay, '00:00', timeZone) };
}

export function windowOf(schedule: BulletinSchedule | null, timeZone: string): MaintenanceWindow {
  const [start, end] = [written(schedule?.startsAt, timeZone), written(schedule?.endsAt, timeZone)];
  const visibleFrom = schedule?.visibleFrom ?? null;
  const form = { day: start.day || end.day, from: start.time, to: end.time, endDay: null, seenDay: visibleFrom === null ? null : written(visibleFrom, timeZone).day };
  // The day it ends is only said when the two hours do not tell it.
  return end.day === '' || scheduleOf(form, timeZone).endsAt?.slice(0, 16) === schedule?.endsAt?.slice(0, 16) ? form : { ...form, endDay: end.day };
}

export function draftForm(now: number, timeZone: string, kind: BulletinKind): DraftForm {
  return { kind, title: '', text: '', components: [], companyIds: null, stage: 'INVESTIGATING', day: dayOf(now, timeZone), time: clockOf(now, timeZone), window: windowOf(null, timeZone) };
}

export function formOfBulletin(bulletin: Bulletin, timeZone: string): DraftForm {
  const started = written(bulletin.startedAt, timeZone);
  return {
    kind: bulletin.kind,
    title: bulletin.title,
    text: bulletin.draftText ?? '',
    components: bulletin.components.map(({ id, impact }) => ({ componentId: id, impact: impact ?? (bulletin.kind === 'INCIDENT' ? null : 'DEGRADED') })),
    companyIds: companyIdsOf(bulletin),
    stage: (['INVESTIGATING', 'IDENTIFIED', 'MONITORING'] as const).find((stage) => stage === bulletin.stage) ?? 'INVESTIGATING',
    ...started,
    window: windowOf(bulletin.schedule, timeZone),
  };
}

export function draftRequest(form: DraftForm, timeZone: string): CreateBulletinRequest {
  const said = { title: form.title.trim(), text: form.text.trim(), audience: companyAudience(form.companyIds) };
  return form.kind === 'INCIDENT'
    ? { kind: 'INCIDENT', ...said, components: form.components.map((component) => ({ ...component })), stage: form.stage, startedAt: instantOf(form.day, form.time, timeZone) }
    : { kind: 'MAINTENANCE', ...said, components: form.components.map(({ componentId }) => ({ componentId })), schedule: scheduleOf(form.window, timeZone) };
}

/** What a published one says from now on; `undefined` while it lacks an impact, or one of the hours of a maintenance. Those nobody touched go back as `read` has them, not cut to the minute. */
export function changeRequest(form: DraftForm, read: Bulletin, expectedVersion: number, timeZone: string): DescribeBulletinRequest | undefined {
  const request = draftRequest(form, timeZone);
  const { title, audience } = request;
  if (request.kind === 'INCIDENT') {
    const components = form.components.flatMap(({ componentId, impact }) => (impact === null ? [] : [{ componentId, impact }]));
    return components.length < form.components.length ? undefined : { expectedVersion, kind: 'INCIDENT', title, audience, components };
  }
  const untouched = JSON.stringify(form.window) === JSON.stringify(windowOf(read.schedule, timeZone));
  const { startsAt, endsAt, visibleFrom } = (untouched ? read.schedule : null) ?? request.schedule;
  return startsAt === null || endsAt === null ? undefined : { expectedVersion, kind: 'MAINTENANCE', title, audience, components: request.components, schedule: { startsAt, endsAt, visibleFrom } };
}
