
/**
 * The SLA badge of a ticket (ADR-0058 §4): the most urgent of its two customer clocks, as the inbox row and the header of the ticket show it. A breached clock comes before one
 * at risk, one at risk before one on time, and a paused one last; among equals, the one due first. The time is wall-clock time to (or since) the due moment the API computed in
 * business time: the panel never recomputes a target. A running clock whose due moment passed since the last read already reads as breached. It works on any named clocks:
 * the customer clocks of a ticket (`firstResponse`, `resolution`) and the level clocks of an escalation (`take`, `resolve`, §6), each named by `tickets.sla.clock.<name>`.
 */
export type SlaClockName = 'firstResponse' | 'resolution' | 'take' | 'resolve';
/** One clock as the API reads it, for a ticket or an escalation: the moments are `null` or absent when they do not apply. */
export interface SlaClockLike {
  readonly state: string;
  readonly standing: string;
  readonly dueAt?: string | null;
  readonly breachedAt?: string | null;
  readonly metAt?: string | null;
}
export type SlaTone = 'onTime' | 'atRisk' | 'breached' | 'paused' | 'met';
export interface SlaBadge<C extends string = SlaClockName> {
  readonly tone: SlaTone;
  readonly clock: C;
  /** The moment the badge is about: the due moment, the breach, or when the target was met. A paused clock has none. */
  readonly at?: string;
  /** The time left (on time, at risk) or passed (breached), in milliseconds. */
  readonly spanMs?: number;
}
export type Translate = (key: string, params?: Record<string, unknown>) => string;

const RANK: Record<SlaTone, number> = { breached: 4, atRisk: 3, onTime: 2, paused: 1, met: 0 };
const MINUTE = 60_000;

function badgeOf<C extends string>(clock: C, value: SlaClockLike, now: number): SlaBadge<C> | undefined {
  if (value.state === 'PAUSED') return { tone: 'paused', clock };
  if (value.state !== 'RUNNING' || value.dueAt == null) return undefined;
  const due = Date.parse(value.dueAt);
  if (Number.isNaN(due)) return undefined; // a moment it cannot read is not shown as a made-up time
  if (value.standing === 'BREACHED' || due <= now) {
    const since = value.breachedAt == null ? due : Date.parse(value.breachedAt);
    return { tone: 'breached', clock, at: value.dueAt, spanMs: Math.max(0, now - since) };
  }
  return { tone: value.standing === 'AT_RISK' ? 'atRisk' : 'onTime', clock, at: value.dueAt, spanMs: due - now };
}

/** Of two badges of the same tone, the one due first: the most overdue among breached ones. */
const dueFirst = (a: SlaBadge<string>, b: SlaBadge<string>): boolean => (a.at === undefined || b.at === undefined ? false : Date.parse(a.at) < Date.parse(b.at));

/**
 * The badge of an SLA, or `undefined` when there is nothing to show. A clock that is `null` (a ticket without a live first-response clock, ADR-0135 §4) is left out. `withMet` (the detail) shows a met target when no clock runs; a row never does. `order` lists the clocks
 * from the first target to the last (the order of the object by default): among equals the earlier one leads, and of two met targets the last one is shown.
 */
export function slaBadge<C extends string>(clocks: Readonly<Record<C, SlaClockLike | null>> | undefined, now: number, options: { withMet?: boolean; order?: readonly C[] } = {}): SlaBadge<C> | undefined {
  if (clocks === undefined) return undefined;
  const order = options.order ?? (Object.keys(clocks) as C[]);
  let best: SlaBadge<C> | undefined;
  for (const name of order) {
    const value = clocks[name];
    const badge = value === null ? undefined : badgeOf(name, value, now);
    if (badge === undefined) continue;
    if (best === undefined || RANK[badge.tone] > RANK[best.tone] || (RANK[badge.tone] === RANK[best.tone] && dueFirst(badge, best))) best = badge;
  }
  if (best !== undefined || options.withMet !== true) return best;
  const metClock = [...order].reverse().find((name) => clocks[name]?.standing === 'MET');
  if (metClock === undefined) return undefined;
  const metAt = clocks[metClock]?.metAt;
  return metAt == null ? { tone: 'met', clock: metClock } : { tone: 'met', clock: metClock, at: metAt };
}

/** A span of time in at most two units (`3 d 4 h`, `2 h 15 min`, `45 min`), never under a minute: what is left is rounded up, what has passed down. */
export function spanText(ms: number, round: 'up' | 'down', t: Translate): string {
  const total = Math.max(1, round === 'up' ? Math.ceil(ms / MINUTE) : Math.floor(ms / MINUTE));
  const days = Math.floor(total / 1440);
  const hours = Math.floor((total % 1440) / 60);
  const minutes = total % 60;
  const parts: string[] = [];
  if (days > 0) parts.push(t('tickets.sla.span.days', { n: days }));
  if (hours > 0) parts.push(t('tickets.sla.span.hours', { n: hours }));
  if (days === 0 && minutes > 0) parts.push(t('tickets.sla.span.minutes', { n: minutes }));
  return parts.slice(0, 2).join(' ');
}

/** The words of the badge: «Vence en 2 h 15 min», «En riesgo · vence en 40 min», «Vencido hace 1 h», «En pausa», «Cumplido». */
export function slaBadgeText(badge: SlaBadge<string>, t: Translate): string {
  if (badge.tone === 'paused' || badge.tone === 'met') return t(`tickets.sla.badge.${badge.tone}`);
  return t(`tickets.sla.badge.${badge.tone}`, { time: spanText(badge.spanMs ?? 0, badge.tone === 'breached' ? 'down' : 'up', t) });
}

/** The titles of the clocks of a ticket, and of the level clocks of an escalation: those agree with «plazo» («Resolver · cumplido el …»), not with «resolución». */
export const TICKET_SLA_TITLES = 'tickets.sla.title';
export const LEVEL_SLA_TITLES = 'escalations.sla.title';

/** The title of the badge: the clock and the absolute moment in the viewer's zone («Primera respuesta · vence el 15 oct 2026, 14:30»). */
export function slaBadgeTitle(badge: SlaBadge<string>, t: Translate, formatMoment: (iso: string) => string, titles: string = TICKET_SLA_TITLES): string {
  const clock = t(`tickets.sla.clock.${badge.clock}`);
  if (badge.at === undefined) return badge.tone === 'paused' ? t(`${titles}.paused`, { clock }) : clock;
  return t(`${titles}.${badge.tone}`, { clock, at: formatMoment(badge.at) });
}

/** When the clock to take an escalation breached, if it stopped after that (someone took it late): the detail says so once nothing urges it any more. */
export function takenLateAt(sla: { readonly take: SlaClockLike | null } | null | undefined): string | undefined {
  const take = sla?.take; // `null`: the leg has no live take clock (ADR-0136 §4), so there is no late take to say
  return take != null && take.state === 'STOPPED' && take.breachedAt != null ? take.breachedAt : undefined;
}
