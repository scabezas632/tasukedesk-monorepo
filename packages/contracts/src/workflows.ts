import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
const instant = z.iso.datetime();
/** The roles of a product, from the least to the most privileged (`ProductRole`). */
const productRole = z.enum(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
/** What must hold for an edge to run (golden rule 6). Kept equal to the API's `TransitionValidator` by a test there. */
const validator = z.enum(['NO_OPEN_ESCALATIONS']);

/** One edge of a published version, as a PRODUCT_ADMIN reads it: between which statuses, who may run it (`null`: any agent that can work the ticket) and what must hold. Ids only. */
const workflowTransitionSchema = z.object({
  fromStatusId: id,
  toStatusId: id,
  conditions: z.object({ minimumRole: productRole.nullable(), assigneeOnly: z.boolean(), teamIds: z.array(id) }),
  validators: z.array(validator),
});

/**
 * One published version of the flow of a product, in full (ADR-0002, ADR-0027): versions are immutable, tickets keep the one they were created with. A response schema is an
 * allowlist: bookkeeping (the version of the document) never leaves.
 */
export const workflowVersionSchema = z
  .object({ id, productId: id, number: z.number().int().min(1), publishedAt: instant, transitions: z.array(workflowTransitionSchema) })
  .meta({ id: 'WorkflowVersion' });
export type WorkflowVersion = z.infer<typeof workflowVersionSchema>;

/** A version in a list: which one it is, when it was published and how many edges it has (a version may hold a thousand: the edges are read one version at a time). */
export const workflowVersionSummarySchema = z
  .object({ id, productId: id, number: z.number().int().min(1), publishedAt: instant, transitionCount: z.number().int().min(0) })
  .meta({ id: 'WorkflowVersionSummary' });
export type WorkflowVersionSummary = z.infer<typeof workflowVersionSummarySchema>;

/** The page of `GET /v1/products/:productId/workflow-versions`: the versions of the product, newest first. STRICT: a parameter nobody declared is refused, not ignored. */
export const listWorkflowVersionsQuerySchema = z.strictObject({ limit: pageLimitSchema, cursor: pageCursorSchema }); // no component of its own: the document expands the properties of a query schema into the parameters
export type ListWorkflowVersionsQuery = z.infer<typeof listWorkflowVersionsQuerySchema>;

/** One page of `GET /v1/products/:productId/workflow-versions`: the versions, newest first, and where the next page begins (`null` when this one was the last). */
export const workflowVersionListSchema = z.object({ items: z.array(workflowVersionSummarySchema), nextCursor: z.string().nullable() }).meta({ id: 'WorkflowVersionList' });
export type WorkflowVersionList = z.infer<typeof workflowVersionListSchema>;
