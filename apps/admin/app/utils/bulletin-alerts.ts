import type { BulletinAlerts, BulletinAlertsSummary, BulletinSummary, FewNames } from '@tasuke/sdk';
import { elapsedWords, momentWords, timeToday } from './bulletins';
import { formatDateTime } from './format';
import type { Saying } from './maintenance';
import { dayWords, momentOfDay } from './monitoring';

/** What the monitoring said of a bulletin (ADR-0173 §6), in words for the team. The name of a service is somebody else's text: it is shown as text, and no customer reads it. */

interface Counting extends Saying {
  readonly t: (key: string, named: Record<string, unknown>, choice?: number) => string;
}

export type Alerted = BulletinSummary & { readonly alerts: BulletinAlertsSummary };

/** Whether a draft waits for a person because of an alert: one that nobody wrote, or one that somebody wrote while an alert of it is active. */
export const isToReview = (draft: BulletinSummary): draft is Alerted => draft.alerts !== null && (draft.createdBy === null || draft.alerts.active > 0);

/** Of the drafts of one failure, the one that stays when they are joined: one that a person wrote, or else saved, before one that nobody did; and then the first that came. */
export function stayingOf<T extends BulletinSummary>(drafts: readonly T[]): T | undefined {
  const rank = ({ createdBy, untouched }: BulletinSummary): number => (createdBy !== null ? 0 : untouched ? 2 : 1);
  return [...drafts].sort((one, other) => rank(one) - rank(other) || Date.parse(one.createdAt) - Date.parse(other.createdAt))[0];
}

/** How a bulletin is named in a list: the draft of an alert may have no title yet. */
export const bulletinTitle = ({ title, components }: { readonly title: string; readonly components: readonly unknown[] }, t: (key: string) => string): string =>
  title || t(`shirase.bulletins.untitled.${components.length === 0 ? 'noComponent' : 'noTitle'}`);

const listed = (names: readonly string[], locale: string): string => new Intl.ListFormat(locale, { type: 'conjunction' }).format(names);

/** «Ingreso, Compras, Informes y 4 más». */
export const fewWords = ({ names, more }: FewNames, { t, locale }: Pick<Counting, 't' | 'locale'>): string => listed(more === 0 ? names : [...names, t('shirase.bulletins.companies.more', { count: more }, more)], locale);

/** The tools that said it, by the name of their connections. */
export const sourceWords = ({ sources }: Pick<BulletinAlertsSummary, 'sources'>, { t, locale }: Counting): string => (sources.length === 0 ? t('shirase.bulletins.alerts.tool', {}) : listed(sources, locale));

/** «a las 08:05» when it was today, else «ayer a las 22:05» or «el 3 dic 2026 a las 09:00». */
export function atWords(iso: string, { t, locale, now }: Counting): string {
  const time = timeToday(iso, now, locale);
  return time === undefined ? momentOfDay(iso, now, locale, t) : t('shirase.bulletins.alerts.atTime', { time });
}

/** «Se descarta solo mañana.», with the time when it is today; none of a draft that does not go away by itself. */
function discardWords(discardsAt: string | null, { t, locale, now }: Counting): string[] {
  if (discardsAt === null) return [];
  const when = timeToday(discardsAt, now, locale) === undefined ? dayWords(discardsAt, now, locale, t) : momentOfDay(discardsAt, now, locale, t);
  return [t('shirase.bulletins.alerts.discards', { when })];
}

/** «New Relic avisó por legacy-sync a las 08:05 y se recuperó a las 08:20. Se descarta solo mañana.» */
export function recoveredLine(alerts: BulletinAlertsSummary, saying: Counting): string {
  const { t } = saying;
  const { sources, services, firstFiredAt, recoveredAt, discardsAt } = alerts;
  const told = t('shirase.bulletins.alerts.told', { source: sourceWords(alerts, saying), services: fewWords(services, saying), when: atWords(firstFiredAt, saying) }, Math.max(1, sources.length));
  const recovered = recoveredAt === null ? `${told}.` : t('shirase.bulletins.alerts.recoveredLine', { told, when: atWords(recoveredAt, saying) }, services.names.length + services.more);
  return [recovered, ...discardWords(discardsAt, saying)].join(' ');
}

/** «New Relic avisó a las 09:12. Las 2 alertas siguen activas.» */
export function alertsLine(alerts: Omit<BulletinAlertsSummary, 'services'>, saying: Counting): string {
  const { t } = saying;
  const { sources, total, active, firstFiredAt, recoveredAt, discardsAt } = alerts;
  const said = [t('shirase.bulletins.alerts.since', { source: sourceWords(alerts, saying), when: atWords(firstFiredAt, saying) }, Math.max(1, sources.length))];
  if (active === total) said.push(t('shirase.bulletins.alerts.allActive', { count: total }, total));
  else if (active > 0) said.push(t('shirase.bulletins.alerts.someActive', { count: active, total }, active));
  else if (recoveredAt !== null) said.push(t('shirase.bulletins.alerts.allRecovered', { count: total, when: atWords(recoveredAt, saying) }, total));
  return [...said, ...discardWords(discardsAt, saying)].join(' ');
}

/** «Alertas de New Relic y Grafana por legacy-sync», which names no tool once its connection is gone. */
export const alertedLine = (alerts: BulletinAlertsSummary, saying: Counting): string =>
  saying.t(`shirase.bulletins.alerts.${alerts.sources.length === 0 ? 'about' : 'of'}`, { source: sourceWords(alerts, saying), services: fewWords(alerts.services, saying) }, alerts.total);

/** «Alertas de New Relic y Grafana», over a list of them. */
export const alertsTitle = ({ sources }: Pick<BulletinAlertsSummary, 'sources'>, { t, locale }: Counting): string =>
  sources.length === 0 ? t('shirase.bulletins.alerts.plain', {}) : t('shirase.bulletins.alerts.from', { source: listed(sources, locale) });

/** «Desde las 09:12», with the day when it was another. */
export function sinceThen(iso: string, { t, locale, now }: Counting): string {
  const time = timeToday(iso, now, locale);
  return time === undefined ? t('shirase.bulletins.alerts.sinceDate', { date: momentWords(iso, now, locale) }) : t('shirase.bulletins.alerts.sinceTime', { time });
}

/** When an alert was active: «Desde las 09:12» while it is, «09:12 a 11:02» once it recovered. */
export function activeWords({ firstFiredAt, recoveredAt }: Pick<BulletinAlerts['latest'][number], 'firstFiredAt' | 'recoveredAt'>, saying: Counting): string {
  if (recoveredAt === null) return sinceThen(firstFiredAt, saying);
  const { t, locale, now } = saying;
  const to = timeToday(recoveredAt, Date.parse(firstFiredAt), locale) ?? momentWords(recoveredAt, now, locale);
  return t('shirase.bulletins.alerts.span', { from: momentWords(firstFiredAt, now, locale), to });
}

/** Who discarded a draft and when, or that it went away by itself and how long its alerts took to recover; `undefined` for one that nobody discarded. */
export function discardedLine(
  { discarded, alerts }: Pick<BulletinSummary, 'discarded'> & { readonly alerts: Pick<BulletinAlertsSummary, 'firstFiredAt' | 'recoveredAt'> | null },
  { t, locale }: Counting,
): string | undefined {
  if (discarded === null) return undefined;
  const date = formatDateTime(discarded.at, locale);
  if (discarded.by !== null) return t('shirase.bulletins.discardedOn.by', { name: discarded.by.displayName ?? t('shirase.bulletins.someone', {}), date });
  const alone = t('shirase.bulletins.discardedOn.alone', { date });
  if (!alerts?.recoveredAt) return alone;
  return `${alone} ${t('shirase.bulletins.discardedOn.recovered', { elapsed: elapsedWords(Date.parse(alerts.recoveredAt) - Date.parse(alerts.firstFiredAt)) })}`;
}
