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
    /** ADR-0077 §5: whether the signing secret of the connected app is saved; the secret itself is write-only. */
    signingSecretSaved: z.boolean(),
    manifest: z.string(),
  })
  .meta({ id: 'SlackApp' });
export type SlackApp = z.infer<typeof slackAppSchema>;

/** The two tokens to save (write-only: validated with Slack, sealed at once, never answered back). Strict: a typo in a key must not drop a token silently. */
export const connectSlackAppRequestSchema = z.strictObject({ botToken: z.string().min(1).max(255), appToken: z.string().min(1).max(255) }).meta({ id: 'ConnectSlackAppRequest' });
export type ConnectSlackAppRequest = z.infer<typeof connectSlackAppRequestSchema>;

/**
 * ADR-0077 §5: the signing secret of the connected Slack app, which verifies Slackbot's requests to the MCP gate. Write-only, like the tokens: sealed at
 * once, never answered back. Strict.
 */
export const setSlackSigningSecretRequestSchema = z.strictObject({ signingSecret: z.string().min(1).max(255) }).meta({ id: 'SetSlackSigningSecretRequest' });
export type SetSlackSigningSecretRequest = z.infer<typeof setSlackSigningSecretRequestSchema>;

/** The workspace the saved tokens belong to. */
export const slackAppConnectedSchema = z.object({ workspace: slackWorkspaceSchema }).meta({ id: 'SlackAppConnected' });
export type SlackAppConnected = z.infer<typeof slackAppConnectedSchema>;

/** A channel the bot is a member of, for the pickers of the panel. `external`: shared with another organization (Slack Connect); it receives public-safe messages only. */
export const slackChannelSchema = z.object({ id: z.string(), name: z.string(), isPrivate: z.boolean(), external: z.boolean() }).meta({ id: 'SlackChannel' });
export type SlackChannel = z.infer<typeof slackChannelSchema>;

/** The channels to choose from; none, with `connected: false`, while the installation has no Slack app (ADR-0037). */
export const slackChannelListSchema = z.object({ connected: z.boolean(), channels: z.array(slackChannelSchema) }).meta({ id: 'SlackChannelList' });
export type SlackChannelList = z.infer<typeof slackChannelListSchema>;

/** The channel chosen for a product, a team or the triage queue; `null` before one is. */
export const chosenSlackChannelSchema = z
  .object({ channel: z.object({ id: z.string(), name: z.string(), external: z.boolean() }).nullable() })
  .meta({ id: 'ChosenSlackChannel' });
export type ChosenSlackChannel = z.infer<typeof chosenSlackChannelSchema>;

/** The channel to use, by the id the picker gave, or `null` to stop posting there. Strict, like every setting. */
export const chooseSlackChannelRequestSchema = z.strictObject({ channelId: z.string().min(1).max(40).nullable() }).meta({ id: 'ChooseSlackChannelRequest' });
export type ChooseSlackChannelRequest = z.infer<typeof chooseSlackChannelRequestSchema>;

/**
 * ADR-0140 §3, §5: whether the signed-in agent can receive the direct messages of their notices. `ORGANIZATION_OFF`: the organization has no connected Slack app or did not
 * turn on «Mensajes directos»; `NO_SLACK_USER`: no user of the installation's workspace has the agent's e-mail; `AVAILABLE`: both hold. It says nothing of the agent's own
 * preferences (their notification matrix holds those).
 */
export const slackDirectMessagesAvailabilitySchema = z
  .object({ status: z.enum(['AVAILABLE', 'ORGANIZATION_OFF', 'NO_SLACK_USER']) })
  .meta({ id: 'SlackDirectMessagesAvailability' });
export type SlackDirectMessagesAvailability = z.infer<typeof slackDirectMessagesAvailabilitySchema>;
