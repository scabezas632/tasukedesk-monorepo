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
