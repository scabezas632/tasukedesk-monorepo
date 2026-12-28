import type { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';
import type { BulletinKind, BulletinStage } from '../../domain/bulletin.js';
import type { ComponentState } from '../../domain/component-state.js';

/** The words of a public status page (ADR-0173 §8). A stage, a state or a kind is called here as in the widget: a customer reads both. */
export interface StatusPageCopy {
  /** `null`: the general page. */
  readonly title: (system: string | null) => string;
  /** What a site that shows a link to the page says of it: never how things are, since it keeps its own copy. */
  readonly description: string;
  /** When it was read; the second one, on a phone. */
  readonly readToday: readonly [wide: string, narrow: string];
  readonly atHour: (clock: string) => string;
  readonly refresh: string;
  readonly calm: string;
  readonly calmText: string;
  /** How components are, in a sentence. */
  readonly are: Readonly<Record<Exclude<ComponentState, 'OPERATIONAL'>, { readonly one: string; readonly many: string }>>;
  readonly since: (clock: string, day?: string) => string;
  readonly until: (clock: string, day?: string) => string;
  /** The hours of a maintenance to come; `day`, when it ends on another. */
  readonly window: (from: string, to: string, day?: string) => string;
  /** When something that is over was; with a second day when it ended on another. */
  readonly during: (day: string, from: string, to: string, until?: string) => string;
  readonly on: (day: string, clock: string) => string;
  readonly planned: string;
  readonly components: string;
  /** Those of no system, beside the ones of a system. */
  readonly others: string;
  readonly footnote: string;
  readonly past: string;
  /** The bars of a component for whoever does not see them: `marked`, the days that something was told of. */
  readonly bars: (component: string, marked: readonly string[]) => string;
  /** What was told of a day: `OPERATIONAL`, nothing. */
  readonly days: Readonly<Record<ComponentState, string>>;
  /** One day, or from the first to the last of some in a row. */
  readonly dayRun: (from: string, to?: string) => string;
  /** Where the bars begin and end. */
  readonly ends: readonly [first: string, last: string];
  /** What unfolds the list below the bars. */
  readonly seeAll: (count: number) => string;
  readonly nothing: string;
  readonly nothingElse: string;
  readonly edited: string;
  readonly states: Readonly<Record<ComponentState, string>>;
  readonly stages: Readonly<Record<BulletinStage, string>>;
  readonly kinds: Readonly<Record<BulletinKind, string>>;
  /** A link that does not answer: never why. */
  readonly unavailable: string;
  readonly unavailableText: string;
  /** A page that is not shown now, because of a fault or of too many openings: never which. */
  readonly failed: string;
  readonly failedText: string;
}

/** «las 10:42», and «la 01:05»: always in one line. */
const las = (clock: string): string => `${/^0?1:/.test(clock) ? 'la' : 'las'}\u00a0${clock}`;

const COPY: Readonly<Record<CustomerLanguage, StatusPageCopy>> = {
  es: {
    title: (system) => (system === null ? 'Estado del servicio' : `Estado de ${system}`),
    description: 'Incidentes, mantenciones y los últimos 90 días.',
    readToday: ['Actualizado hoy', 'Hoy'],
    atHour: (clock) => `a ${las(clock)}`,
    refresh: 'Actualizar',
    calm: 'Sin problemas informados',
    calmText: 'No hay incidentes abiertos ni mantenciones en curso.',
    // «no funciona», and not «está caído»: nobody knows here whether «Asistencia» would be «caída».
    are: { DOWN: { one: 'no funciona', many: 'no funcionan' }, DEGRADED: { one: 'tiene problemas', many: 'tienen problemas' }, MAINTENANCE: { one: 'está en mantención', many: 'están en mantención' } },
    since: (clock, day) => (day === undefined ? `Desde ${las(clock)}` : `Desde el ${day} a ${las(clock)}`),
    until: (clock, day) => (day === undefined ? `hasta ${las(clock)}` : `hasta el ${day} a ${las(clock)}`),
    window: (from, to, day) => (day === undefined ? `De ${from} a ${to}` : `Desde ${las(from)} hasta el ${day} a ${las(to)}`),
    during: (day, from, to, until) => (until === undefined ? `${day}, de ${from} a ${to}` : `Desde el ${day} a ${las(from)} hasta el ${until} a ${las(to)}`),
    on: (day, clock) => `${day} a ${las(clock)}`,
    planned: 'Mantención programada',
    components: 'Componentes',
    others: 'Otros componentes',
    footnote: '«Operativo» quiere decir que no hay problemas informados.',
    past: 'Últimos 90 días',
    bars: (component, marked) => `${component}, un cuadro por día de los últimos 90. ${marked.length === 0 ? 'Sin comunicados' : marked.join('; ')}.`,
    days: { OPERATIONAL: 'Sin comunicados', MAINTENANCE: 'Mantención', DEGRADED: 'Con problemas', DOWN: 'Caído' },
    dayRun: (from, to) => (to === undefined ? from : `Del ${from} al ${to}`),
    ends: ['Hace 90 días', 'Hoy'],
    seeAll: (count) => (count === 1 ? 'Ver el comunicado' : `Ver los ${String(count)} comunicados`),
    nothing: 'No hubo comunicados en los últimos 90 días.',
    nothingElse: 'No hubo más comunicados en los últimos 90 días.',
    edited: 'Editada',
    states: { OPERATIONAL: 'Operativo', MAINTENANCE: 'En mantención', DEGRADED: 'Con problemas', DOWN: 'Caído' },
    stages: { INVESTIGATING: 'Investigando', IDENTIFIED: 'Identificado', MONITORING: 'En observación', RESOLVED: 'Resuelto', SCHEDULED: 'Programada', IN_PROGRESS: 'En curso', FINISHED: 'Terminada' },
    kinds: { INCIDENT: 'Incidente', MAINTENANCE: 'Mantención' },
    unavailable: 'Esta página no está disponible',
    unavailableText: 'Revisa que el enlace esté completo. Si te lo enviaron, pide que te lo envíen de nuevo.',
    failed: 'No podemos mostrar el estado ahora',
    failedText: 'Vuelve a intentarlo en un minuto.',
  },
  en: {
    title: (system) => (system === null ? 'Service status' : `${system} status`),
    description: 'Incidents, maintenance and the last 90 days.',
    readToday: ['Updated today', 'Today'],
    atHour: (clock) => `at ${clock}`,
    refresh: 'Refresh',
    calm: 'No reported problems',
    calmText: 'There are no open incidents and no maintenance in progress.',
    are: { DOWN: { one: 'is down', many: 'are down' }, DEGRADED: { one: 'is having problems', many: 'are having problems' }, MAINTENANCE: { one: 'is under maintenance', many: 'are under maintenance' } },
    since: (clock, day) => (day === undefined ? `Since ${clock}` : `Since ${day} at ${clock}`),
    until: (clock, day) => (day === undefined ? `until ${clock}` : `until ${day} at ${clock}`),
    window: (from, to, day) => (day === undefined ? `From ${from} to ${to}` : `From ${from} until ${day} at ${to}`),
    during: (day, from, to, until) => (until === undefined ? `${day}, from ${from} to ${to}` : `From ${day} at ${from} to ${until} at ${to}`),
    on: (day, clock) => `${day} at ${clock}`,
    planned: 'Scheduled maintenance',
    components: 'Components',
    others: 'Other components',
    footnote: '“Operational” means that no problems have been reported.',
    past: 'Last 90 days',
    bars: (component, marked) => `${component}, one box for each of the last 90 days. ${marked.length === 0 ? 'No notices' : marked.join('; ')}.`,
    days: { OPERATIONAL: 'No notices', MAINTENANCE: 'Maintenance', DEGRADED: 'Having problems', DOWN: 'Down' },
    dayRun: (from, to) => (to === undefined ? from : `${from} to ${to}`),
    ends: ['90 days ago', 'Today'],
    seeAll: (count) => (count === 1 ? 'See the notice' : `See the ${String(count)} notices`),
    nothing: 'There were no notices in the last 90 days.',
    nothingElse: 'There were no other notices in the last 90 days.',
    edited: 'Edited',
    states: { OPERATIONAL: 'Operational', MAINTENANCE: 'Under maintenance', DEGRADED: 'Having problems', DOWN: 'Down' },
    stages: { INVESTIGATING: 'Investigating', IDENTIFIED: 'Identified', MONITORING: 'Monitoring', RESOLVED: 'Resolved', SCHEDULED: 'Scheduled', IN_PROGRESS: 'In progress', FINISHED: 'Finished' },
    kinds: { INCIDENT: 'Incident', MAINTENANCE: 'Maintenance' },
    unavailable: 'This page is not available',
    unavailableText: 'Check that the link is complete. If somebody sent it to you, ask them to send it again.',
    failed: 'We cannot show the status right now',
    failedText: 'Try again in a minute.',
  },
};

export const statusPageCopyOf = (locale: CustomerLanguage): StatusPageCopy => COPY[locale];
