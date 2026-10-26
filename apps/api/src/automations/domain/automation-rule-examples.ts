import type { AutomationRuleDefinition } from './automation-rule.js';

/**
 * ADR-0085 §8: the example every product gets, DISABLED: «Cerrar los resueltos tras N días», with 4 days (decision of 2026-10-25) counted from when the
 * ticket was solved, so a reopening starts it again. It closes without writing to the customer (the notice before closing is out of scope, conflict C13).
 * Its name is user-facing DATA, seeded in Spanish and editable by the product admin, like the default statuses (ADR-0020): not UI copy, never i18n. The
 * stored threshold is in hours (96), which the admin edits like any other rule.
 */
export const AUTO_CLOSE_SOLVED_EXAMPLE: AutomationRuleDefinition = {
  name: 'Cerrar los resueltos tras 4 días',
  trigger: { type: 'TIME', after: { amount: 96, unit: 'HOURS' }, status: { category: 'SOLVED', statusId: null } },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_STATUS_CATEGORY', category: 'CLOSED' }],
  stopProcessing: false,
};

/**
 * The `automation_example_seeds` collection: the products that got their example rules (ADR-0085 §8), one mark per product. The mark outlives the rule, so
 * an example an admin deleted is never seeded again, whether by the handler of a new product or by the migration of the existing ones.
 */
export interface AutomationExampleSeeds {
  isSeeded(productId: string): Promise<boolean>;
  /** Marks the product as seeded with its example rule. A second mark of the product is a fault (the unique id), which rolls its unit of work back. */
  markSeeded(productId: string, ruleId: string, at: Date): Promise<void>;
}
