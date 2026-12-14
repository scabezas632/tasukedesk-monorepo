import type { AutomationAction, AutomationRule, AutomationStatusCheck } from '@tasuke/sdk';

/** The actions that change the status of a ticket (ADR-0144 §1); a rule holds one at most. */
export type StatusAction = Extract<AutomationAction, { type: 'SET_STATUS' | 'SET_STATUS_CATEGORY' }>;

export const isStatusAction = (action: AutomationAction): action is StatusAction => action.type === 'SET_STATUS' || action.type === 'SET_STATUS_CATEGORY';

/** The parts of a rule, saved or not, that decide whether its status action works (ADR-0144 §3). */
export type StatusCheckScope = Pick<AutomationRule, 'trigger' | 'conditions' | 'actions'>;

/**
 * What the panel warns about before saving or turning on a rule (ADR-0144 §4): why its status action works from no status, or `CHECK_FAILED` when that could not be
 * checked. It never blocks: the administrator may be writing the rule before publishing the flow.
 */
export type StatusDoubt = NonNullable<AutomationStatusCheck['reason']> | 'CHECK_FAILED';
