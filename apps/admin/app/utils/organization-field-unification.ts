import type { CustomField, CustomFieldUnification, CustomFieldUnificationCandidateReason, CustomFieldUnificationFailureReason, CustomFieldUnifications } from '@tasuke/sdk';

/** ADR-0120 §5, §12: why a product's field cannot be unified, said in words (never the code). */
export const unificationReasonKey = (reason: CustomFieldUnificationCandidateReason): string => `organizationFields.unify.reasons.${reason}`;

/** ADR-0120 §5: why a unification failed at the switch (it merged nothing), said in words (never the code). */
export const unificationFailureKey = (reason: NonNullable<CustomFieldUnificationFailureReason>): string => `organizationFields.unify.failureReasons.${reason}`;

/** Whether any unification into the field still runs: the page asks again until none does. */
export const anyUnificationRunning = (view: CustomFieldUnifications): boolean => view.unifications.some((u) => u.status === 'RUNNING');

/**
 * The progress of one unification in words: while it runs, the tickets done of the ones it found (tickets written meanwhile are counted too, so the total never
 * shows less than what is done); once done, how many tickets use the organization field.
 */
export function unificationProgressOf(u: CustomFieldUnification): { key: string; params: Record<string, number> } | null {
  const done = u.rewritten.tickets;
  if (u.status === 'FAILED') return null; // no progress to tell: said with its reason (`unificationFailureKey`)
  if (u.status === 'COMPLETED') return { key: 'organizationFields.unify.completed', params: { done } };
  return { key: 'organizationFields.unify.running', params: { done, total: Math.max(done, u.ticketsAtStart) } };
}

/** ADR-0120 §5: a field of the product being unified into an organization field is read only on «Formulario» until it ends. */
export const isUnifyingField = (field: Pick<CustomField, 'unifyingInto'>): boolean => field.unifyingInto != null; // absent or null: not unifying
