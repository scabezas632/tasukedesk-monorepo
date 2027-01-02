import { NOBODY_MARKED } from './erasure-plan.js';
import type { PersonMarks } from './erasure-plan.js';

/** What of a person is corrected (ADR-0191 §5). What they wrote is not: a message says what was said. */
export const CORRECTED_FIELDS = ['NAME', 'EMAIL'] as const;
export type CorrectedField = (typeof CORRECTED_FIELDS)[number];

export interface CorrectionCounts {
  readonly fields: readonly CorrectedField[];
  /** How many tickets had another value in their copy. */
  readonly tickets: number;
}

/** Whose data are corrected, and each time it was done: what, never the values. `addresses` is always empty: what is only in copy has no name nor address of its own. */
export interface Correction extends PersonMarks {
  readonly done: readonly (CorrectionCounts & { readonly at: Date; readonly by: string })[];
}

export const NOTHING_CORRECTED: Correction = Object.freeze({ contactIds: NOBODY_MARKED.contactIds, addresses: NOBODY_MARKED.addresses, done: [] });
