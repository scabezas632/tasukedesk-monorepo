import type { Clock } from '../../shared/kernel/clock.js';
import { SlaClockState, SlaStanding, standingOf } from '../../shared/kernel/sla-clock.js';
import type { ClockCalendar, SlaClockSnapshot } from '../../shared/kernel/sla-clock.js';
import { liveTakeOf } from '../domain/level-sla.js';
import type { LegSlaSnapshot } from '../domain/level-sla.js';
import { clockCalendarOf } from './escalation-sla-keeper.js';
import type { LevelSlaTermsDirectory } from './ports/level-sla-terms.directory.js';

/** One level clock as it stands when read (ADR-0058 §4, §6): what a badge shows. */
export interface LevelSlaClockView {
  readonly state: SlaClockState;
  readonly standing: SlaStanding;
  /** While it runs: when it reaches its target. */
  readonly dueAt: Date | null;
  /** Once it reached its target; for a running clock past its due instant, that instant (the stored clock records it on its next change). */
  readonly breachedAt: Date | null;
  readonly metAt: Date | null;
}

/**
 * The level SLA of the current leg of an escalation, when read, with the SLA policy its clocks kept (ADR-0060 §8.6, §8.8): its id and name, or `null` and
 * `policyDeleted` once the product deleted it. The three are absent for clocks started before the policies.
 */
export interface LevelSlaView {
  /** ADR-0136 §4, §5: `null` when the leg has no take clock or has it suspended: the badge shows the time to resolve alone. */
  readonly take: LevelSlaClockView | null;
  readonly resolve: LevelSlaClockView;
  readonly policyId?: string;
  readonly policyName?: string | null;
  readonly policyDeleted?: boolean;
}

function clockView(clock: SlaClockSnapshot, now: Date, calendar: ClockCalendar): LevelSlaClockView {
  const standing = standingOf(clock, now, calendar);
  const running = clock.state === SlaClockState.RUNNING;
  const breachedAt = clock.breachedAt ?? (standing === SlaStanding.BREACHED && running ? clock.dueAt : null);
  return { state: clock.state, standing, dueAt: running ? clock.dueAt : null, breachedAt, metAt: clock.metAt };
}

/**
 * The read side of the level clocks (ADR-0058 §4, §6): each clock of the current leg with its standing at the instant it is read, with the product's calendar.
 * `null` for a leg without clocks, and for a product whose SLA is off now (§8: no badge for a product with the SLA off). The SLA of each product is read once.
 */
export class LevelSlaViews {
  constructor(private readonly deps: { readonly terms: LevelSlaTermsDirectory; readonly clock: Clock }) {}

  async viewsOf(rows: readonly { readonly productId: string; readonly teamId: string; readonly levelSla: LegSlaSnapshot | null }[]): Promise<Array<LevelSlaView | null>> {
    const now = this.deps.clock.now();
    const calendars = new Map<string, ClockCalendar | null>();
    const measures = new Map<string, (teamId: string) => boolean>();
    const names = new Map<string, ReadonlyMap<string, string>>();
    const views: Array<LevelSlaView | null> = [];
    for (const row of rows) {
      if (row.levelSla === null) {
        views.push(null);
        continue;
      }
      if (!calendars.has(row.productId)) {
        const terms = await this.deps.terms.termsOf(row.productId, null);
        calendars.set(row.productId, terms.isSome() && terms.unwrap().enabled ? clockCalendarOf(terms.unwrap()) : null);
        if (terms.isSome()) measures.set(row.productId, (teamId) => terms.unwrap().measuresTakeAt(teamId));
      }
      const calendar = calendars.get(row.productId) ?? null;
      if (calendar === null) {
        views.push(null);
        continue;
      }
      // ADR-0136 §3: the live switch of the team rules before the background task has suspended the take: a take nobody met shows only while its team measures it.
      const unmeasured = measures.get(row.productId)?.(row.teamId) === false && row.levelSla.take?.metAt === null && row.levelSla.take.state !== SlaClockState.STOPPED;
      const take = unmeasured ? null : liveTakeOf(row.levelSla);
      const clocks = { take: take === null ? null : clockView(take, now, calendar), resolve: clockView(row.levelSla.resolve, now, calendar) };
      const { policyId } = row.levelSla;
      if (policyId === null) {
        views.push(clocks); // started before the policies (ADR-0060)
        continue;
      }
      if (!names.has(row.productId)) names.set(row.productId, await this.deps.terms.policyNamesOf(row.productId));
      const name = names.get(row.productId)?.get(policyId);
      views.push({ ...clocks, policyId, policyName: name ?? null, policyDeleted: name === undefined });
    }
    return views;
  }
}
