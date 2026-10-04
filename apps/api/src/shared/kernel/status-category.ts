/**
 * The fixed categories every custom status belongs to (ADR-0002, golden rule 5): SLA, analytics and automations work on
 * these, never on a status name, so a product can rename or add statuses without breaking reports. Shared kernel because
 * products owns the statuses and ticketing, escalations and analytics all speak in categories.
 *
 * What each one does to the SLA clock (running, paused, stopped) is Phase 4: nothing about it is stored here.
 * `PENDING_TRIAGE` and `DISCARDED` are system states outside any workflow and have no category (ADR-0018, ADR-0024).
 */
export const StatusCategory = {
  NEW: 'NEW',
  OPEN: 'OPEN',
  WAITING_CUSTOMER: 'WAITING_CUSTOMER',
  ON_HOLD: 'ON_HOLD',
  SOLVED: 'SOLVED',
  CLOSED: 'CLOSED',
} as const;
export type StatusCategory = (typeof StatusCategory)[keyof typeof StatusCategory];

/** In the order a ticket lives through them. Frozen, so nothing widens the set at runtime. */
export const STATUS_CATEGORIES: readonly StatusCategory[] = Object.freeze([
  StatusCategory.NEW,
  StatusCategory.OPEN,
  StatusCategory.WAITING_CUSTOMER,
  StatusCategory.ON_HOLD,
  StatusCategory.SOLVED,
  StatusCategory.CLOSED,
]);

export const isStatusCategory = (value: string): value is StatusCategory => (STATUS_CATEGORIES as readonly string[]).includes(value);
