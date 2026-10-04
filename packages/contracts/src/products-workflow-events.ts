import { z } from 'zod';

const id = z.uuid();
/** A workflow version number (1, 2, ...): what a ticket stores as `workflowVersion`. */
const version = z.number().int().min(1);

/**
 * Payload contract of the workflow events of the products context (outbox, ADR-0021). Strict on purpose: the transitions
 * themselves (status ids, team ids, conditions) are the content of the stored version, not of the audit trail, so the
 * event says only which version was published and which one it follows.
 */
export const productsWorkflowEventSchemas = {
  'products.workflow-version-published': z.strictObject({ productId: id, workflowId: id, from: version.nullable(), to: version }),
} as const;
