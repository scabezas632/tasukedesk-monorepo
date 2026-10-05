import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';

/**
 * What must hold for a transition to run, evaluated by ticketing when a ticket moves (ADR-0002). Only the one golden rule 6 demands
 * exists today. The products context declares the set (`TransitionValidator`) and a test of its adapter fails when the two differ;
 * a validator that ticketing does not know is never skipped: it is a fault.
 */
export type TransitionValidatorName = 'NO_OPEN_ESCALATIONS';

/** Who may make a transition, as data (ADR-0017, ADR-0027). They all must hold; an empty or null one asks nothing of that kind. */
export interface TransitionConditions {
  /** At least this role in the product; `null` for any agent that can work the ticket. */
  readonly minimumRole: ProductRole | null;
  /** Only the agent the ticket is assigned to. */
  readonly assigneeOnly: boolean;
  /** Members of any of these teams; empty for any team. */
  readonly teamIds: readonly string[];
}

/** One edge of the workflow version a ticket runs on, as ticketing needs to read it. */
export interface TransitionRule {
  readonly fromStatusId: string;
  readonly toStatusId: string;
  /** The category of the target (golden rule 5): what the ticket keeps and what the event says. */
  readonly toCategory: StatusCategory;
  /**
   * The target was archived after the version was published. ADR-0027: archiving does not rewrite the versions already published,
   * so ticketing treats a transition into an archived status as not available. A ticket that sits in an archived status can still
   * leave it by the edges of its version.
   */
  readonly toArchived: boolean;
  readonly conditions: TransitionConditions;
  readonly validators: readonly TransitionValidatorName[];
}

/**
 * What the ticketing context asks of the products context about a workflow (ADR-0027, docs/03): the edge of the VERSION a ticket
 * runs on (a ticket keeps its version, and publishing a new one does not touch it) from the status it is in to the one it is asked
 * to move to. `None` when that version has no such edge. The products context implements it.
 */
export interface WorkflowDirectory {
  transitionOf(productId: string, workflowVersion: number, fromStatusId: string, toStatusId: string): Promise<Option<TransitionRule>>;
  /**
   * Whether that VERSION has a transition from or to the status. A ticket reopened by a customer message goes to the status with the REOPEN role outside
   * the edges (ADR-0035); a version published before the rule may not know it, and ticketing reopens the ticket anyway and reports it.
   */
  referencesStatus(productId: string, workflowVersion: number, statusId: string): Promise<boolean>;
}
