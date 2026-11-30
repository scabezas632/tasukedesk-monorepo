import { z } from 'zod';

/**
 * The organization's Linear connection over HTTP (ADR-0124 §1). The tokens are server-only (golden rule 10): no schema here has a place for one.
 */

/** Where the panel sends the browser to consent at Linear, and until when the attempt waits for it to come back. */
export const linearAuthorizationSchema = z.object({ authorizationUrl: z.url(), expiresAt: z.iso.datetime() }).meta({ id: 'LinearAuthorization' });
export type LinearAuthorization = z.infer<typeof linearAuthorizationSchema>;

/** What Linear sent back to the panel's callback page (`/integrations/linear/callback`). */
export const completeLinearConnectionRequestSchema = z.strictObject({ state: z.string().min(1).max(512), code: z.string().min(1).max(2048) }).meta({ id: 'CompleteLinearConnectionRequest' });
export type CompleteLinearConnectionRequest = z.infer<typeof completeLinearConnectionRequestSchema>;

/** `REVOKED`: Linear refused the refresh token (the app was uninstalled or its grant revoked); an administrator connects again. */
export const linearConnectionStatusValueSchema = z.enum(['CONNECTED', 'REVOKED']).meta({ id: 'LinearConnectionStatusValue' });

export const linearConnectionSchema = z
  .object({
    /** The Linear workspace (Linear calls it organization). */
    workspace: z.object({ id: z.string(), name: z.string(), urlKey: z.string() }),
    status: linearConnectionStatusValueSchema,
    connectedAt: z.iso.datetime(),
    /** The agent who connected it. */
    connectedBy: z.uuid().nullable(),
  })
  .meta({ id: 'LinearConnection' });
export type LinearConnection = z.infer<typeof linearConnectionSchema>;

/** `configured: false` while the installation has no Linear OAuth app (`LINEAR_OAUTH_CLIENT_*`): nothing can be connected. */
export const linearConnectionStateSchema = z.object({ configured: z.boolean(), connection: linearConnectionSchema.nullable() }).meta({ id: 'LinearConnectionState' });
export type LinearConnectionState = z.infer<typeof linearConnectionStateSchema>;

/** A Linear id (Linear uses UUIDs). */
export const linearIdSchema = z.string().regex(/^[A-Za-z0-9-]{1,64}$/).meta({ id: 'LinearId' });

/** A team of the connected workspace; `key` is the prefix of its issue identifiers (`ENG-123`). */
export const linearTeamSchema = z.object({ id: linearIdSchema, name: z.string(), key: z.string() }).meta({ id: 'LinearTeam' });
export type LinearTeam = z.infer<typeof linearTeamSchema>;
export const linearTeamListSchema = z.object({ teams: z.array(linearTeamSchema) }).meta({ id: 'LinearTeamList' });
export type LinearTeamList = z.infer<typeof linearTeamListSchema>;

export const linearProjectSchema = z.object({ id: linearIdSchema, name: z.string() }).meta({ id: 'LinearProject' });
export type LinearProject = z.infer<typeof linearProjectSchema>;
export const linearProjectListSchema = z.object({ projects: z.array(linearProjectSchema) }).meta({ id: 'LinearProjectList' });
export type LinearProjectList = z.infer<typeof linearProjectListSchema>;

/** A workflow state of a team. `type` is Linear's category: triage, backlog, unstarted, started, completed, canceled or duplicate; `position` orders them. */
export const linearWorkflowStateSchema = z.object({ id: linearIdSchema, name: z.string(), type: z.string(), position: z.number() }).meta({ id: 'LinearWorkflowState' });
export type LinearWorkflowState = z.infer<typeof linearWorkflowStateSchema>;
export const linearWorkflowStateListSchema = z.object({ states: z.array(linearWorkflowStateSchema) }).meta({ id: 'LinearWorkflowStateList' });
export type LinearWorkflowStateList = z.infer<typeof linearWorkflowStateListSchema>;

/** ADR-0124 §3: what a comment written in Linear becomes in the ticket. `INTERNAL_NOTE` by default; `PUBLIC_REPLY` goes through `ReplyToCustomer`. */
export const linearCommentModeSchema = z.enum(['INTERNAL_NOTE', 'PUBLIC_REPLY']).meta({ id: 'LinearCommentMode' });
export type LinearCommentMode = z.infer<typeof linearCommentModeSchema>;

/** The most rows a status table holds: far more than a team's workflow states or a product's statuses. */
export const LINEAR_STATUS_TABLE_MAX_ROWS = 200;

/** ADR-0124 §6, Linear → Tasuke: a workflow state of the team and the status of the product it moves the ticket to. */
const linearStateToStatusSchema = z.strictObject({ linearStateId: linearIdSchema, statusId: z.uuid() }).meta({ id: 'LinearStateToStatus' });
/** ADR-0124 §6, Tasuke → Linear: a status of the product and the workflow state of the team it moves the issue to. */
const statusToLinearStateSchema = z.strictObject({ statusId: z.uuid(), linearStateId: linearIdSchema }).meta({ id: 'StatusToLinearState' });
/**
 * A status table holds one row per key (its Linear state, or its Tasuke status, whose UUID is compared in any letter case): a second row of the same key
 * would make the sync ambiguous. The issue points at the repeated row. The domain refuses it too.
 */
const oneRowPer =
  <T>(keyOf: (row: T) => string) =>
  (rows: readonly T[], ctx: z.RefinementCtx<readonly T[]>): void => {
    const seen = new Set<string>();
    rows.forEach((row, index) => {
      const key = keyOf(row);
      if (seen.has(key)) ctx.addIssue({ code: 'custom', message: 'validation.duplicates', path: [index], input: row });
      seen.add(key);
    });
  };

/** ADR-0124 §4: what of Tasuke's text goes to Linear, both off by default. */
const linearContentSwitchesSchema = z.strictObject({ publicMessages: z.boolean(), internalNotes: z.boolean() }).meta({ id: 'LinearContentSwitches' });

/**
 * Links a product to a team (and optionally a project) of the connected workspace, or changes its link (ADR-0124 §1, §3, §4, §6). A state or a status
 * without a row in its table does not sync. Each id is checked against Linear and the product.
 */
export const configureLinearProductLinkRequestSchema = z
  .strictObject({
    teamId: linearIdSchema,
    projectId: linearIdSchema.nullable(),
    commentMode: linearCommentModeSchema,
    content: linearContentSwitchesSchema,
    /** One row per Linear state. */
    statusesFromLinear: z
      .array(linearStateToStatusSchema)
      .max(LINEAR_STATUS_TABLE_MAX_ROWS)
      .superRefine(oneRowPer((row) => row.linearStateId)),
    /** One row per Tasuke status. */
    statusesToLinear: z
      .array(statusToLinearStateSchema)
      .max(LINEAR_STATUS_TABLE_MAX_ROWS)
      .superRefine(oneRowPer((row) => row.statusId.toLowerCase())),
  })
  .meta({ id: 'ConfigureLinearProductLinkRequest' });
export type ConfigureLinearProductLinkRequest = z.infer<typeof configureLinearProductLinkRequestSchema>;

/** A product's link. The team and project names are what Linear said when the link was saved, for display only. */
export const linearProductLinkSchema = z
  .object({
    /** The workspace of the team: a link whose workspace is not the organization's current connection does not sync. */
    workspaceId: linearIdSchema,
    /** The organization is connected now to another workspace than `workspaceId`: the link does not sync until it is saved again. */
    workspaceMismatch: z.boolean(),
    team: linearTeamSchema,
    project: linearProjectSchema.nullable(),
    commentMode: linearCommentModeSchema,
    content: linearContentSwitchesSchema,
    statusesFromLinear: z.array(linearStateToStatusSchema),
    statusesToLinear: z.array(statusToLinearStateSchema),
    linkedAt: z.iso.datetime(),
    linkedBy: z.uuid().nullable(),
    updatedAt: z.iso.datetime(),
    updatedBy: z.uuid().nullable(),
  })
  .meta({ id: 'LinearProductLink' });
export type LinearProductLink = z.infer<typeof linearProductLinkSchema>;

/** `linked: true` with its `link`, or `linked: false` (and `link: null`) while the product has no link: its new tickets create no issue. */
export const linearProductLinkStateSchema = z
  .discriminatedUnion('linked', [z.object({ linked: z.literal(true), link: linearProductLinkSchema }), z.object({ linked: z.literal(false), link: z.null() })])
  .meta({ id: 'LinearProductLinkState' });
export type LinearProductLinkState = z.infer<typeof linearProductLinkStateSchema>;

/** A ticket's issue in Linear (ADR-0124 §2): its identifier (`ENG-123`) and its address in Linear. Never anything of the ticket's text. */
export const linearTicketIssueSchema = z
  .object({ identifier: z.string().min(1).max(64), url: z.url().max(2048) })
  .meta({ id: 'LinearTicketIssue' });
export type LinearTicketIssue = z.infer<typeof linearTicketIssueSchema>;

/**
 * `linked: true` with its `issue`, or `linked: false` (and `issue: null`) while the ticket has none: the panel offers «Crear issue en Linear» only then.
 * `previous`: for a ticket a move opened (ADR-0124 §8), the detached issue of the ticket it came from («Issue anterior»), else `null`. `creatable`: whether
 * «Crear issue en Linear» can make the issue now (no issue yet, not moved away, the product linked to the connected workspace); the API still decides who asks.
 */
const previousIssue = linearTicketIssueSchema.nullable();
export const linearTicketIssueStateSchema = z
  .discriminatedUnion('linked', [
    z.object({ linked: z.literal(true), issue: linearTicketIssueSchema, previous: previousIssue, creatable: z.boolean() }),
    z.object({ linked: z.literal(false), issue: z.null(), previous: previousIssue, creatable: z.boolean() }),
  ])
  .meta({ id: 'LinearTicketIssueState' });
export type LinearTicketIssueState = z.infer<typeof linearTicketIssueStateSchema>;
