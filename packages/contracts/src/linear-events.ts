import { z } from 'zod';

const uuid = z.uuid();
/** A Linear id (Linear uses UUIDs): a bound that refuses any text, so nothing else can ride in the audit trail under `workspaceId`. */
const linearId = z.string().regex(/^[A-Za-z0-9-]{1,64}$/);

/**
 * Payload contract of the Linear context's events (outbox, ADR-0021, ADR-0124 §1). The connection and the workspace by id, and why a connection ended: never
 * a token, a code, the workspace's name or anybody's address.
 */
export const linearEventSchemas = {
  /** An administrator connected the organization's Linear workspace (the administrator is the envelope's actor). */
  'linear.connected': z.strictObject({ connectionId: uuid, workspaceId: linearId }),
  /** The connection was removed and its tokens forgotten: by an administrator, or replaced by a new connection. */
  'linear.disconnected': z.strictObject({ connectionId: uuid, workspaceId: linearId, reason: z.enum(['BY_ADMIN', 'REPLACED']) }),
  /** Linear refused the refresh token (`invalid_grant`): the connection stays, revoked, until an administrator connects again. */
  'linear.connection-revoked': z.strictObject({ connectionId: uuid, workspaceId: linearId }),
} as const;
export type LinearEventType = keyof typeof linearEventSchemas;
