import type { StatusCategory } from '../../shared/kernel/status-category.js';
import { asksNothingOfWhoMoves } from '../../shared/kernel/transition-conditions.js';
import type { StatusCatalog } from '../domain/status-catalog.js';
import type { Workflow } from '../domain/workflow.js';

/**
 * A version of a product's flow, published or a draft, as the automations read it to say where the status action of a rule works (ADR-0144 §3): ids and
 * categories only. Its shape is the automations context's `AutomationFlow`, written again here so this context imports nothing of its domain.
 */
export interface WorkflowOutline {
  /** Every status of the product, archived ones too, in the catalog's order. */
  readonly statuses: readonly { readonly statusId: string; readonly category: StatusCategory }[];
  /** The default NEW status: where a new ticket of the product starts. */
  readonly startStatusId: string;
  /** The edges to an ACTIVE status: one to an archived status is not available to a ticket (ADR-0027). `asksWhoMoves`: no automation takes it. */
  readonly transitions: readonly { readonly fromStatusId: string; readonly toStatusId: string; readonly asksWhoMoves: boolean }[];
}

export function workflowOutlineOf(catalog: StatusCatalog, workflow: Workflow): WorkflowOutline {
  const { statuses, defaultNewStatusId } = catalog.toSnapshot();
  return {
    statuses: statuses.map(({ id, category }) => ({ statusId: id, category })),
    startStatusId: defaultNewStatusId,
    transitions: workflow
      .toSnapshot()
      .transitions.filter((edge) => catalog.activeCategoryOf(edge.toStatusId) !== undefined)
      .map(({ fromStatusId, toStatusId, conditions }) => ({ fromStatusId, toStatusId, asksWhoMoves: !asksNothingOfWhoMoves(conditions) })),
  };
}
