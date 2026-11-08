import { z } from 'zod';

/**
 * ADR-0103 §6: the MCP clients an organization can enable, one entry each. Adding a client is one more entry here; the API, the panel and the audit event read
 * this list. `claude` covers Claude web, Desktop and Claude Code (decision of 2026-11-07); it needs nothing of the installation (ADR-0037: no Slack).
 */
export const MCP_CLIENT_IDS = ['slackbot', 'claude'] as const;
export type McpClientId = (typeof MCP_CLIENT_IDS)[number];
export const mcpClientIdSchema = z.enum(MCP_CLIENT_IDS);

/** One enabled client. A strict object, so the per-client flags of a later ADR (ADR-0104 §7, still a proposal) are refused until they exist. */
const mcpClientEntrySchema = z.strictObject({ client: mcpClientIdSchema });

/** A list of enabled clients, each one once. */
const mcpClientListSchema = z
  .array(mcpClientEntrySchema)
  .max(MCP_CLIENT_IDS.length)
  .refine((entries) => new Set(entries.map((entry) => entry.client)).size === entries.length, { error: 'validation.duplicates' });

/**
 * Why a known client cannot be enabled now, a fixed code: Slackbot needs the installation's Slack app (ADR-0077 §8, ADR-0103 §6) and its signing secret
 * (ADR-0077 §5). Clients tolerate a code they do not know yet.
 */
export const MCP_CLIENT_UNAVAILABLE_REASONS = ['SLACK_NOT_CONNECTED', 'SLACK_SIGNING_SECRET_MISSING'] as const;
export type McpClientUnavailableReason = (typeof MCP_CLIENT_UNAVAILABLE_REASONS)[number];

/**
 * Where one known client stands: enabled or not, and whether it can be enabled now (`unavailableReason` says why not, `null` when it can). An enabled client
 * may be unavailable (Slack was disconnected after Slackbot was enabled): it stays enabled, and can always be disabled.
 */
export const mcpClientStandingSchema = z
  .object({ client: mcpClientIdSchema, enabled: z.boolean(), available: z.boolean(), unavailableReason: z.enum(MCP_CLIENT_UNAVAILABLE_REASONS).nullable() })
  .meta({ id: 'McpClientStanding' });
export type McpClientStanding = z.infer<typeof mcpClientStandingSchema>;

/**
 * ADR-0103 §6: the MCP clients the organization enabled, off by default (`updatedAt` null: never set, so none), and every client this build knows, in a fixed
 * order, with where it stands (`catalog`): what a client needs to show the clients without asking anything else.
 */
export const mcpClientsSchema = z
  .object({ clients: z.array(z.object({ client: mcpClientIdSchema })), updatedAt: z.iso.datetime().nullable(), catalog: z.array(mcpClientStandingSchema) })
  .meta({ id: 'McpClients' });
export type McpClients = z.infer<typeof mcpClientsSchema>;

/** ADR-0103 §6: the whole list of enabled MCP clients (TENANT_ADMIN only, decided by the API). Strict: a typo is never silently ignored in a setting. */
export const configureMcpClientsRequestSchema = z.strictObject({ clients: mcpClientListSchema }).meta({ id: 'ConfigureMcpClientsRequest' });
export type ConfigureMcpClientsRequest = z.infer<typeof configureMcpClientsRequestSchema>;

/** The payload of `installation.mcp-clients-configured` (ADR-0103 §6): the list as it is after the change; the actor rides on the envelope. */
export const mcpClientsConfiguredPayloadSchema = z.strictObject({ clients: mcpClientListSchema });

/** ADR-0077 §2: the arguments of the `get_ticket` tool, a closed schema: the exact number people use (`IBU-1042`, in capitals), never free text. */
export const getTicketToolArgumentsSchema = z.strictObject({
  number: z.string().regex(/^[A-Z]{2,5}-[1-9][0-9]{0,14}$/).meta({ description: 'The exact ticket number, for example IBU-1042' }),
});
export type GetTicketToolArguments = z.infer<typeof getTicketToolArgumentsSchema>;

const standing = z.enum(['ON_TIME', 'AT_RISK', 'BREACHED', 'PAUSED', 'MET', 'STOPPED']);

/**
 * ADR-0077 §3: what `get_ticket` answers, facts only, as an allowlist (`z.object` strips anything else). Never the customer's e-mail or phone, never a message,
 * an internal note, an excerpt, the subject the customer opened with, an attachment or its name, nor the text of an escalation. The working subject is the only
 * text a person wrote, with the contact's exact e-mail replaced. A link is `null` when the panel's address is not known.
 */
export const getTicketToolResultSchema = z.object({
  number: z.string(),
  product: z.string().nullable(),
  subject: z.string().nullable(),
  contact: z.object({ name: z.string(), company: z.string().nullable() }),
  status: z.object({ name: z.string().nullable(), category: z.enum(['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED']) }),
  priority: z.enum(['LOW', 'NORMAL', 'HIGH', 'URGENT']),
  topic: z.string().nullable(),
  assignee: z.string().nullable(),
  sla: z.object({ firstResponse: standing, resolution: standing }).nullable(),
  url: z.string().nullable(),
  escalations: z.array(
    z.object({
      state: z.enum(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']),
      team: z.string().nullable(),
      level: z.number().int(),
      assignee: z.string().nullable(),
      sla: z.object({ take: standing, resolve: standing }).nullable(),
      linkedTickets: z.number().int().min(1),
      url: z.string().nullable(),
    }),
  ),
});
export type GetTicketToolResult = z.infer<typeof getTicketToolResultSchema>;
