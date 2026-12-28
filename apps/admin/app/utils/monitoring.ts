import type { MonitoredService, MonitoringConnection, MonitoringSignal, MonitoringSignalOutcome } from '@tasuke/sdk';
import type { IconName } from '../components/ui/icons';
import { agoWords, timeToday } from './bulletins';
import { dayOf, startOfDay } from './date-range';
import { formatDate, formatDateTime } from './format';

/** The connections with a monitoring tool (ADR-0173 §6) as the panel reads them. The API decides; what a tool sent is somebody else's text, shown as text and nothing else. */
export type MonitoringTool = MonitoringConnection['tool'];

export const MONITORING_TOOLS = ['NEW_RELIC', 'DATADOG', 'GRAFANA', 'ALERTMANAGER', 'OTHER'] as const satisfies readonly MonitoringTool[];
/** Generic icons, never a brand logo (ADR-0132 §1). */
export const TOOL_ICONS: Readonly<Record<MonitoringTool, IconName>> = { NEW_RELIC: 'chart', DATADOG: 'search', GRAFANA: 'sliders', ALERTMANAGER: 'bell', OTHER: 'code' };
export const toolFrom = (value: unknown): MonitoringTool => MONITORING_TOOLS.find((tool) => tool === value) ?? 'NEW_RELIC';
/** Grafana and Alertmanager send their own message, so the connection says which label of an alert names the service. */
export const namesItsLabel = (tool: MonitoringTool): boolean => tool === 'GRAFANA' || tool === 'ALERTMANAGER';
export const USUAL_LABEL = 'service';
/** What is sent of the label that somebody typed: the usual one when the field was left empty, and nothing for the other tools. */
export const labelToSend = (tool: MonitoringTool, typed: string): { serviceLabel?: string } => (namesItsLabel(tool) ? { serviceLabel: typed.trim() || USUAL_LABEL } : {});

export const KEY_HEADER = 'X-Monitoring-Key';
/** A key is `tsm_<prefix>_<secret>`: its prefix is no secret, and tells it from another without showing it. */
export const shownKey = (prefix: string): string => `tsm_${prefix}…`;
export const prefixOf = (key: string): string => key.split('_')[1] ?? '';
/** Where a tool sends its signals. An installation that was not told its public address has the API at the address of the panel (ADR-0052 §2). */
export const signalsAddress = (url: string | null): string => url ?? `${window.location.origin}/v1/monitoring/signals`;
export const MONITORING_PATH = '/shirase/monitoring';
export const connectPath = (tool?: MonitoringTool): string => `${MONITORING_PATH}/new${tool === undefined ? '' : `?tool=${tool}`}`;
/** The services are a tab of the page of the monitoring, which its address names. */
export const SERVICES_TAB = 'services';
export const SERVICES_PATH = `${MONITORING_PATH}?tab=${SERVICES_TAB}`;
export const connectionPath = (connectionId: string): string => `${MONITORING_PATH}/${encodeURIComponent(connectionId)}`;

export const inUse = <Connection extends { readonly revokedAt: string | null }>(connections: readonly Connection[]): Connection[] => connections.filter(({ revokedAt }) => revokedAt === null);

type Translate = (key: string, named: Record<string, unknown>) => string;
const DAY = 86_400_000;

const sameDay = (iso: string, instant: number, locale: string, zone?: string): boolean => formatDate(iso, locale, zone) === formatDate(new Date(instant).toISOString(), locale, zone);
const nearDay = (iso: string, now: number, locale: string, zone?: string): 'today' | 'yesterday' | 'tomorrow' | 'other' =>
  ([['today', 0], ['yesterday', -DAY], ['tomorrow', DAY]] as const).find(([, offset]) => sameDay(iso, now + offset, locale, zone))?.[0] ?? 'other';

/** «hoy a las 10:42», «mañana a las 10:42», else «el 3 dic 2026 a las 09:00». */
export function momentOfDay(iso: string, now: number, locale: string, t: Translate, zone?: string): string {
  const day = nearDay(iso, now, locale, zone);
  const time = formatDateTime(iso, locale, zone).slice(-5);
  return t(`shirase.monitoring.moment.${day}`, day === 'other' ? { date: formatDate(iso, locale, zone), time } : { time });
}

/** How long ago within the hour, else the moment. */
export function lastSeenWords(iso: string, now: number, locale: string, t: Translate, zone?: string): string {
  return now - Date.parse(iso) >= 3_600_000 ? momentOfDay(iso, now, locale, t, zone) : agoWords(iso, now, t);
}

/** «hoy», «ayer» or «el 3 dic 2026»: the day something was made. */
export function dayWords(iso: string, now: number, locale: string, t: Translate, zone?: string): string {
  return t(`shirase.monitoring.day.${nearDay(iso, now, locale, zone)}`, { date: formatDate(iso, locale, zone) });
}

export const startOfToday = (now: number, zone: string): string => new Date(startOfDay(dayOf(now, zone), zone) ?? now - DAY).toISOString();

/** The last alert that named a service: which tool sent it, one of your own by the name of its connection, and when. */
export function alertWords({ lastAlertAt, lastAlertBy }: Pick<MonitoredService, 'lastAlertAt' | 'lastAlertBy'>, now: number, locale: string, t: Translate): string {
  if (lastAlertAt === null) return t('shirase.monitoring.services.noAlert', {});
  const when = momentOfDay(lastAlertAt, now, locale, t);
  if (lastAlertBy === null) return t('shirase.monitoring.services.alertAt', { when });
  return t('shirase.monitoring.services.alertBy', { tool: lastAlertBy.tool === 'OTHER' ? lastAlertBy.name : t(`shirase.monitoring.tools.${lastAlertBy.tool}`, {}), when });
}

/** The same in a column: «Hoy, 09:12», «19 dic 2026» or «Nunca». */
export function alertDay(iso: string | null, now: number, locale: string, t: Translate): string {
  if (iso === null) return t('shirase.monitoring.services.never', {});
  const time = timeToday(iso, now, locale);
  return time === undefined ? formatDate(iso, locale) : t('shirase.monitoring.services.today', { time });
}

/** The sentence of what a signal did, before and after the name of its bulletin; `bulletin` is missing when the sentence names none, or one that no longer exists. */
export interface DeedWords {
  readonly before: string;
  readonly bulletin?: { readonly id: string; readonly name: string };
  readonly after: string;
}

const NAME_MARK = '\u0000';

/** «Creó el borrador Problemas en Ingreso», «Creó un borrador sin componente», «Queda 1 alerta activa en…»: each language says where the name goes. */
export function deedWords({ did, bulletin, left }: MonitoringSignalOutcome, t: (key: string, named: Record<string, unknown>, choice: number) => string): DeedWords {
  const say = (key: string, named: Record<string, unknown> = {}): string => t(`shirase.monitoring.signals.outcome.${key}`, named, left ?? 0);
  if (did === 'NOTHING' || did === 'NO_ROOM') return { before: say(did), after: '' };
  const sentence = say(`${did}.${bulletin?.title ? 'titled' : 'untitled'}`, { name: NAME_MARK, count: left ?? 0 });
  if (bulletin === null) return { before: sentence.replace(NAME_MARK, say('gone')), after: '' };
  const [before = '', after = ''] = sentence.split(NAME_MARK);
  return { before, bulletin: { id: bulletin.id, name: bulletin.title || say(bulletin.components === 0 ? 'noComponent' : 'noTitle') }, after };
}

/** The limits of the API for what is added at once, said before asking it. */
export const SERVICES_ADDED_MAX = 100;
export const SERVICE_NAME_MAX = 200;
const serviceKey = (name: string): string => name.toLowerCase();

/** The names typed, one per line, each once: the case does not tell two services apart. */
export function serviceNames(typed: string): string[] {
  const names = new Map<string, string>();
  for (const line of typed.split('\n')) {
    const name = line.trim();
    if (name !== '' && !names.has(serviceKey(name))) names.set(serviceKey(name), name);
  }
  return [...names.values()];
}

/** The services of a signal that nobody said yet what they affect; one that is not in the table joins it a moment after its signal. */
export function withoutComponent(names: readonly string[], services: readonly MonitoredService[]): string[] {
  const known = new Set(services.filter(({ components }) => components.length > 0).map(({ name }) => serviceKey(name)));
  return serviceNames(names.join('\n')).filter((name) => !known.has(serviceKey(name)));
}

/** The message to paste, for the tools that let it be written; `signal` stands for the word of another tool. In New Relic a service is the alert policy, which every alert has: one that belongs to no entity may name none, and New Relic does not save a body whose nested value is missing. */
export function toolBody(tool: MonitoringTool, signal: string): string | undefined {
  if (tool === 'NEW_RELIC') return '{\n  "externalId": {{ json issueId }},\n  "signal": {{ json state }},\n  "services": {{ json accumulations.policyName }}\n}';
  if (tool === 'DATADOG') return '{\n  "externalId": "$ALERT_CYCLE_KEY",\n  "signal": "$ALERT_TRANSITION",\n  "services": ["$TAGS[service]"]\n}';
  if (tool === 'OTHER') return `{\n  "externalId": "…",\n  "signal": ${JSON.stringify(signal)},\n  "services": ["…"]\n}`;
  return undefined;
}

export const alertmanagerReceiver = (url: string, key: string): string =>
  `receivers:
  - name: tasuke
    webhook_configs:
      - url: ${url}
        send_resolved: true
        http_config:
          http_headers:
            ${KEY_HEADER}:
              secrets: ['${key}']`;

/** It names no service on purpose, so trying the connection never prepares a bulletin. */
export const testCommand = (url: string, key: string): string =>
  `curl -X POST '${url}' \\\n  -H '${KEY_HEADER}: ${key}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"externalId":"test","signal":"fired"}'`;

/** What the guided page says arrived, of signals newest first: the first one taken, else the last one ignored. */
export function firstSignal(signals: readonly MonitoringSignal[]): MonitoringSignal | undefined {
  return signals.findLast((signal) => signal.ignored === null) ?? signals[0];
}
