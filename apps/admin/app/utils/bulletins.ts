import type { AgentMe, Bulletin, BulletinAudience, BulletinSummary, CreateBulletinRequest, ServiceCatalog } from '@tasuke/sdk';
import type { IconName } from '../components/ui/icons';
import { dayOf, startOfDay } from './date-range';
import { formatDate, formatDateTime, UNKNOWN_DATE } from './format';
import { widgetKey } from './service-catalog';

/** The bulletins of Shirase (ADR-0173 §2, §3, §9) as the panel reads and asks them. The API decides; nothing here mounts anything. */
export type IncidentStage = BulletinSummary['stage'];
export type ComponentImpact = BulletinSummary['components'][number]['impact'];
export type ComponentState = ServiceCatalog['groups'][number]['state'];

/** ADR-0173 §9: publishing, updating, correcting and closing are of the Publicador and of the administrator of the organization. The API says the same; this only hides what it refuses. */
export const mayPublish = (agent: AgentMe | undefined): boolean => agent !== undefined && (agent.platformAdmin || agent.bulletinPublisher === true);

/** A draft reaches nobody: who publishes writes one, and any role in Desk above the Lector. */
export const mayDraft = (agent: AgentMe | undefined): boolean => mayPublish(agent) || (agent?.memberships.some((membership) => membership.role !== 'VIEWER') ?? false);

export const STAGES: readonly IncidentStage[] = ['INVESTIGATING', 'IDENTIFIED', 'MONITORING', 'RESOLVED'];
export const STAGE_ICONS: Readonly<Record<IncidentStage, IconName>> = { INVESTIGATING: 'search', IDENTIFIED: 'lightbulb', MONITORING: 'eye', RESOLVED: 'check' };
export const STATE_ICONS: Readonly<Record<ComponentState, IconName>> = { OPERATIONAL: 'check', DEGRADED: 'triangle-alert', DOWN: 'octagon-x' };

export const BULLETIN_TITLE_MAX = 150;
export const BULLETIN_TEXT_MAX = 2000;

export function worstImpact(components: readonly { readonly impact: ComponentImpact }[]): ComponentImpact | undefined {
  if (components.length === 0) return undefined;
  return components.some((component) => component.impact === 'DOWN') ? 'DOWN' : 'DEGRADED';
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

export interface GroupCard {
  readonly id: string;
  /** None for the card of the components without a group. */
  readonly name: string | undefined;
  readonly state: ComponentState;
  readonly open: number;
}

const worstState = (states: readonly ComponentState[]): ComponentState => (states.includes('DOWN') ? 'DOWN' : states.includes('DEGRADED') ? 'DEGRADED' : 'OPERATIONAL');

/** One card per group of components, and one for those without a group, with how many open incidents name each. */
export function groupCards(catalog: ServiceCatalog, open: readonly { readonly components: readonly { readonly id: string }[] }[]): GroupCard[] {
  const count = (ids: readonly string[]): number => open.filter((bulletin) => bulletin.components.some((component) => ids.includes(component.id))).length;
  const cards: GroupCard[] = catalog.groups.map((group) => ({ id: group.id, name: group.name, state: group.state, open: count(group.components.map((c) => c.id)) }));
  if (catalog.components.length > 0) {
    cards.push({ id: 'ungrouped', name: undefined, state: worstState(catalog.components.map((c) => c.state)), open: count(catalog.components.map((c) => c.id)) });
  }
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

export interface DraftForm {
  title: string;
  text: string;
  components: { componentId: string; impact: ComponentImpact }[];
  /** The companies it is for; `null`: every one. With none it is a draft to finish. */
  companyIds: string[] | null;
  stage: Exclude<IncidentStage, 'RESOLVED'>;
  /** `YYYY-MM-DD` and `HH:mm`, in the zone the panel shows dates in; either empty: the draft does not say when it started. */
  day: string;
  time: string;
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

export const companyIdsOf = ({ companies }: Pick<Bulletin, 'companies'>): string[] | null => companies?.map((company) => company.id) ?? null;

export function draftForm(now: number, timeZone: string): DraftForm {
  return { title: '', text: '', components: [], companyIds: null, stage: 'INVESTIGATING', day: dayOf(now, timeZone), time: clockOf(now, timeZone) };
}

export function formOfBulletin(bulletin: Bulletin, timeZone: string): DraftForm {
  const started = bulletin.startedAt === null ? undefined : Date.parse(bulletin.startedAt);
  return {
    title: bulletin.title,
    text: bulletin.draftText ?? '',
    components: bulletin.components.map(({ id, impact }) => ({ componentId: id, impact })),
    companyIds: companyIdsOf(bulletin),
    stage: bulletin.stage === 'RESOLVED' ? 'MONITORING' : bulletin.stage,
    day: started === undefined ? '' : dayOf(started, timeZone),
    time: started === undefined ? '' : clockOf(started, timeZone),
  };
}

export function draftRequest(form: DraftForm, timeZone: string): CreateBulletinRequest {
  return {
    title: form.title.trim(),
    text: form.text.trim(),
    stage: form.stage,
    startedAt: instantOf(form.day, form.time, timeZone),
    components: form.components.map((component) => ({ ...component })),
    audience: companyAudience(form.companyIds),
  };
}
