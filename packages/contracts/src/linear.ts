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
