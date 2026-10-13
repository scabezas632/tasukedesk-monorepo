import { z } from 'zod';

/** A workspace as `auth.test` names it: ids and the workspace's name, never a person (ADR-0054 §3). */
export const slackWorkspaceSchema = z.object({ teamId: z.string(), teamName: z.string(), botUserId: z.string() }).meta({ id: 'SlackWorkspace' });
export type SlackWorkspace = z.infer<typeof slackWorkspaceSchema>;

/**
 * ADR-0054 §2-3: the Slack app of a self-hosted installation, for its administrator: whether one is connected and to which workspace, whether the installation
 * can keep tokens at all (a master key), and the manifest to create the app from. Never a token: they are write-only.
 */
export const slackAppSchema = z
  .object({
    connected: z.boolean(),
    workspace: slackWorkspaceSchema.nullable(),
    connectedAt: z.iso.datetime().nullable(),
    sealingAvailable: z.boolean(),
    manifest: z.string(),
  })
  .meta({ id: 'SlackApp' });
export type SlackApp = z.infer<typeof slackAppSchema>;

/** The two tokens to save (write-only: validated with Slack, sealed at once, never answered back). Strict: a typo in a key must not drop a token silently. */
export const connectSlackAppRequestSchema = z.strictObject({ botToken: z.string().min(1).max(255), appToken: z.string().min(1).max(255) }).meta({ id: 'ConnectSlackAppRequest' });
export type ConnectSlackAppRequest = z.infer<typeof connectSlackAppRequestSchema>;

/** The workspace the saved tokens belong to. */
export const slackAppConnectedSchema = z.object({ workspace: slackWorkspaceSchema }).meta({ id: 'SlackAppConnected' });
export type SlackAppConnected = z.infer<typeof slackAppConnectedSchema>;
