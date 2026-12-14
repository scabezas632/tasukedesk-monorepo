import { z } from 'zod';
import { pageCursorSchema, pageLimitSchema } from './pagination.js';

const id = z.uuid();
const instant = z.iso.datetime();
/**
 * The least role an edge may require, from the least to the most privileged: the roles of a product that work tickets, never the read-only VIEWER (ADR-0121: a
 * Lector never changes a status). Kept equal to the API's `WORKING_PRODUCT_ROLES` by a test there.
 */
const transitionMinimumRole = z.enum(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
/** What must hold for an edge to run (golden rule 6). Kept equal to the API's `TransitionValidator` by a test there. */
const validator = z.enum(['NO_OPEN_ESCALATIONS']);

/** One edge of a published version, as a PRODUCT_ADMIN reads it: between which statuses, who may run it (`null`: any agent that can work the ticket) and what must hold. Ids only. */
const workflowTransitionSchema = z.object({
  fromStatusId: id,
  toStatusId: id,
  conditions: z.object({ minimumRole: transitionMinimumRole.nullable(), assigneeOnly: z.boolean(), teamIds: z.array(id) }),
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

/**
 * One edge of a version to publish. STRICT: an edge is what it says. The conditions and validators are optional (no restriction, no validator); the ids are UUIDs in any letter
 * case. At most 100 teams per edge is a bound of the wire (the domain has none): an edge names a handful of teams, and the bound keeps a request from being the size of a list.
 */
const transitionRequest = z.strictObject({
  fromStatusId: id,
  toStatusId: id,
  conditions: z.strictObject({ minimumRole: transitionMinimumRole.nullable().optional(), assigneeOnly: z.boolean().optional(), teamIds: z.array(id).max(100).optional() }).optional(),
  validators: z.array(validator).max(10).optional(),
});

/**
 * `POST /v1/products/:productId/workflow-versions` (ADR-0017, ADR-0020, ADR-0027): a PRODUCT_ADMIN publishes the NEXT version of the flow: the COMPLETE graph (not a delta)
 * and the version it edited. Publishing on top of any other version is a conflict (409: the other admin's change would be lost silently). The number is the system's (one
 * more than the one it is based on), so it is not part of the request. STRICT. The domain refuses what the wire cannot know: edges that point at an archived status or one that
 * is not the product's, a way into SOLVED without the open-escalations validator, no edge through the REOPEN status, teams of another product.
 */
export const publishWorkflowVersionRequestSchema = z.strictObject({ basedOnVersion: z.number().int().min(1), transitions: z.array(transitionRequest).min(1).max(1000) }).meta({ id: 'PublishWorkflowVersionRequest' });
export type PublishWorkflowVersionRequest = z.infer<typeof publishWorkflowVersionRequestSchema>;

/** What publishing a version answers: its number. */
export const workflowVersionPublishedSchema = z.object({ number: z.number().int().min(1) }).meta({ id: 'WorkflowVersionPublished' });
export type WorkflowVersionPublished = z.infer<typeof workflowVersionPublishedSchema>;

/**
 * `POST /v1/products/:productId/workflow-versions/automation-check` (ADR-0144 §5): the COMPLETE graph of a draft, as it would be published. Read only: publishing
 * never asks it. STRICT.
 */
export const checkWorkflowAutomationsRequestSchema = z.strictObject({ transitions: z.array(transitionRequest).min(1).max(1000) }).meta({ id: 'CheckWorkflowAutomationsRequest' });
export type CheckWorkflowAutomationsRequest = z.infer<typeof checkWorkflowAutomationsRequestSchema>;

/**
 * The ENABLED automation rules that would stop changing the status of a ticket with that draft: each with its name and the statuses its action works from in the
 * current version and not in the draft (it may still work from others). Empty when the draft stops none.
 */
export const workflowAutomationCheckSchema = z
  .object({ items: z.array(z.object({ id, name: z.string(), statusIds: z.array(id) })) })
  .meta({ id: 'WorkflowAutomationCheck' });
export type WorkflowAutomationCheck = z.infer<typeof workflowAutomationCheckSchema>;
