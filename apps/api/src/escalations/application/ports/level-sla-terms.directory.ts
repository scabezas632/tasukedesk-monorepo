import type { Option } from '../../../shared/kernel/result.js';
import type { ClockCalendar } from '../../../shared/kernel/sla-clock.js';
import type { CalendarPeriod, LevelSlaPriority, LevelSlaTargets } from '../../domain/level-sla.js';

/** A product's SLA as the level clocks of its escalations read it (ADR-0058 §6), as configured NOW. */
export interface LevelSlaTerms {
  /** ADR-0060: the policy of the product the level targets come from (the one of the ticket's company, or the default); the clocks of a leg keep it. */
  readonly policyId: string;
  /** Whether the product's clocks run; an escalation of a product with the SLA off gets no level clock. */
  readonly enabled: boolean;
  /** ADR-0059 §1: the instant of the last activation (`null` while off or unknown): only escalations opened since then get level clocks. */
  readonly enabledAt: Date | null;
  /** The product's business calendar now (ADR-0058 §2). */
  readonly calendar: ClockCalendar;
  /** ADR-0059 §3: the calendars the last changes replaced, oldest first, each with the instant it stopped being in force. */
  readonly calendarHistory: readonly CalendarPeriod[];
  /** The level targets in force now for `level` and `priority`; `undefined` for level 1, the help desk, which has the customer's targets. */
  targetsFor(level: number, priority: LevelSlaPriority): LevelSlaTargets | undefined;
  /**
   * ADR-0136 §1: whether the team measures the time to take NOW (the product's switch of that team: on by default, the same for every level, priority and policy).
   * `false` for a team the product turned it off for: its legs start with the time to resolve only and a leg of it that nobody took has the take clock suspended.
   */
  measuresTakeAt(teamId: string): boolean;
  /** ADR-0136 §3: the teams of `measuresTakeAt` that answer `false`, canonical ids: what the background walk looks for. */
  readonly unmeasuredTakeTeamIds: readonly string[];
}

/**
 * What the escalations context asks of the products context for its level clocks (ADR-0058 §6): the SLA of a product as configured now, with the level targets
 * of the policy `companyId` (the company of the escalated ticket) has in the product, or of its default policy when it has none or is `null` (ADR-0060 §3; the
 * calendar and the switch are the product's, the same for every policy). `None` for a product that does not exist. Read in the unit of work of every change
 * that moves a clock.
 */
export interface LevelSlaTermsDirectory {
  termsOf(productId: string, companyId: string | null): Promise<Option<LevelSlaTerms>>;
  /** ADR-0060 §8.6, §8.8: the names of the live policies of the product, by id; a kept id that is not in it is a policy deleted since. */
  policyNamesOf(productId: string): Promise<ReadonlyMap<string, string>>;
}
