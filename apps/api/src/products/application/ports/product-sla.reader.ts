import type { BusinessCalendar } from '../../../shared/kernel/business-calendar.js';
import type { Option } from '../../../shared/kernel/result.js';

// Plain types on purpose: the clocks of ticketing (S3) and escalations (S7) read this port without importing the products domain.

export type SlaPriority = 'URGENT' | 'HIGH' | 'NORMAL' | 'LOW';

/** ADR-0058 §1: the customer's targets on a ticket, in business minutes. */
export interface CustomerSlaTargetView {
  readonly firstResponseMinutes: number;
  readonly resolutionMinutes: number;
}

/** ADR-0058 §6: the targets of an escalation at a level, in business minutes (take: `PENDING → IN_PROGRESS`; resolve: `→ RESOLVED`). */
export interface LevelSlaTargetView {
  readonly takeMinutes: number;
  readonly resolveMinutes: number;
}

/**
 * The effective SLA of a product (ADR-0058): whether its clocks run (`enabled`; off for a product created before ADR-0058, whose tickets get no clock), whether a
 * status of category ON_HOLD pauses the customer's clock (§3), its business calendar (§2) and its targets. Read the level targets with `levelTargetsOf`.
 */
export interface ProductSla {
  readonly productId: string;
  readonly enabled: boolean;
  /** ADR-0059 §1: the instant of the last activation, `null` while off (or unknown): only tickets created since get clocks. */
  readonly enabledAt: Date | null;
  readonly pauseOnHold: boolean;
  /** ADR-0135 §1: whether the customer's first-response clock runs for the product's tickets (the product's, the same for every policy). */
  readonly measureFirstResponse: boolean;
  /** ADR-0136 §1: the teams of the product that do not measure the time to take (the product's, the same for every policy); a team that is gone or not escalated has no effect. */
  readonly unmeasuredTakeTeamIds: readonly string[];
  readonly calendar: BusinessCalendar;
  /**
   * ADR-0059 §3: the calendars the last changes replaced, oldest first, each with the instant it stopped being in force (empty when none changed): time that
   * elapsed before an instant is business time of the calendar in force then.
   */
  readonly calendarHistory: readonly { readonly calendar: BusinessCalendar; readonly until: Date }[];
  readonly customerTargets: Readonly<Record<SlaPriority, CustomerSlaTargetView>>;
  readonly defaultLevelTargets: Readonly<Record<SlaPriority, LevelSlaTargetView>>;
  /** The levels (2 or more) whose targets differ from the default, in level order, each once. */
  readonly levelTargets: readonly { readonly level: number; readonly targets: Readonly<Record<SlaPriority, LevelSlaTargetView>> }[];
}

/**
 * What the products context offers the SLA clocks of other contexts (ADR-0058): the SLA of a product, as configured now (§8: a running clock uses the targets in
 * force when it is recalculated). `None` for a product that does not exist (or an id that is not one). Products implements it (`ProductsSlaReader`, bound to
 * `PRODUCT_SLA_READER`). Since ADR-0060 its targets are the product's DEFAULT policy's (a ticket without a company); `ProductPolicySlaReader` resolves a company's.
 */
export interface ProductSlaReader {
  slaOf(productId: string): Promise<Option<ProductSla>>;
}

/** ADR-0060: the SLA of a product with the targets of one of its policies, and which policy (id, for the clock to keep; name, for the agent to see, §8.6). */
export interface PolicySla extends ProductSla {
  readonly policyId: string;
  readonly policyName: string;
}

/**
 * ADR-0060 §3, §4: the SLA a clock starts with for a ticket of `companyId` (the company of its contact snapshot at that moment; `null`: none): the calendar, the switch and the
 * ON_HOLD pause of the product, with the targets of the policy the company is assigned in the product, or of the default policy when it has none (or a deleted one, §8.2).
 * Pick a priority's targets with `customerTargets[priority]` and a level's with `levelTargetsOf(sla, level)?.[priority]`. `None` for a product that does not exist.
 * A sibling of `ProductSlaReader` so its consumers keep compiling; `ProductsSlaReader` implements both (`PRODUCT_POLICY_SLA_READER`).
 */
export interface ProductPolicySlaReader {
  slaFor(productId: string, companyId: string | null): Promise<Option<PolicySla>>;
  /**
   * ADR-0060 §8.6, §8.8: the name of each live policy of the product, by id, for the agent views that show the policy a clock kept. A clock whose id is not in it
   * kept a policy deleted since. Empty for a product that does not exist (or an id that is not one).
   */
  policyNamesOf(productId: string): Promise<ReadonlyMap<string, string>>;
}

/** The targets of an escalation at `level`: its row, else the default; `undefined` for level 1, the help desk, which has the customer's targets. */
export function levelTargetsOf(sla: ProductSla, level: number): Readonly<Record<SlaPriority, LevelSlaTargetView>> | undefined {
  if (!Number.isSafeInteger(level) || level < 2) return undefined;
  return sla.levelTargets.find((row) => row.level === level)?.targets ?? sla.defaultLevelTargets;
}
