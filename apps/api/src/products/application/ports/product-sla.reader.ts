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
 * `PRODUCT_SLA_READER`); no context consumes it yet (ticketing S3, escalations S7).
 */
export interface ProductSlaReader {
  slaOf(productId: string): Promise<Option<ProductSla>>;
}

/** The targets of an escalation at `level`: its row, else the default; `undefined` for level 1, the help desk, which has the customer's targets. */
export function levelTargetsOf(sla: ProductSla, level: number): Readonly<Record<SlaPriority, LevelSlaTargetView>> | undefined {
  if (!Number.isSafeInteger(level) || level < 2) return undefined;
  return sla.levelTargets.find((row) => row.level === level)?.targets ?? sla.defaultLevelTargets;
}
