import type { WorkflowOutline } from '../workflow-outline.js';

/** An enabled automation rule (ADR-0085) a draft of the flow would stop: its id, its name (configuration, never in an event or a log) and from which statuses. */
export interface StoppedAutomationRule {
  readonly id: string;
  readonly name: string;
  /** The statuses its status action works from in the current version and not in the draft, even if it still works from others. */
  readonly statusIds: readonly string[];
}

/**
 * ADR-0144 §5: which enabled rules of a product stop changing the status of a ticket when a draft of its flow replaces the current version. The automations context
 * implements it (`AutomationRuleWorkflowCheck`, bound through its `AutomationRuleStoreModule`): products never reads rules itself. Read only. Ids are canonical text.
 */
export interface WorkflowAutomationRules {
  listStoppedBy(productId: string, current: WorkflowOutline, draft: WorkflowOutline): Promise<readonly StoppedAutomationRule[]>;
}
