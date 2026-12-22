import { z } from 'zod';
import { publicPageOptionSchema } from './public-pages.js';
import { brandOptionSchema } from './widget-appearance.js';
import { mcpContentDelegationConfiguredPayloadSchema } from './mcp-content.js';
import { mcpActionLimitConfiguredPayloadSchema, mcpActionsDelegationConfiguredPayloadSchema, mcpReplyLimitConfiguredPayloadSchema } from './mcp-actions.js';
import { mcpClientsConfiguredPayloadSchema } from './mcp.js';

/**
 * Payload contract of the installation context's events (outbox, ADR-0021). Strict on purpose: the settings of an organization are recorded as closed facts,
 * never a text.
 */
export const installationEventSchemas = {
  /** ADR-0070 §5: a TENANT_ADMIN turned the message content in integrations on or off; the actor rides on the envelope. */
  'installation.integration-content-configured': z.strictObject({ enabled: z.boolean() }),
  /** ADR-0072 §9: a TENANT_ADMIN saved the attachment retention, with how many files they confirmed would expire; the actor rides on the envelope. */
  'installation.attachment-retention-configured': z.strictObject({
    days: z.number().int().min(7).max(3650),
    startsFrom: z.enum(['TICKET_RESOLVED', 'UPLOADED']),
    confirmedCount: z.number().int().min(0),
  }),
  /** ADR-0103 §6: a TENANT_ADMIN changed the MCP clients the organization enables, with the list as it is now; the actor rides on the envelope. */
  'installation.mcp-clients-configured': mcpClientsConfiguredPayloadSchema,
  /** ADR-0104 §7: a TENANT_ADMIN changed whether a PRODUCT_ADMIN may turn the MCP content of their products on and off; the actor rides on the envelope. */
  'installation.mcp-content-delegation-configured': mcpContentDelegationConfiguredPayloadSchema,
  /** ADR-0153 §5: a TENANT_ADMIN changed whether a PRODUCT_ADMIN may turn the MCP actions of their products on and off; the actor rides on the envelope. */
  'installation.mcp-actions-delegation-configured': mcpActionsDelegationConfiguredPayloadSchema,
  /** ADR-0153 §7: a TENANT_ADMIN changed the maximum of replies per agent per hour that MCP clients may send; the actor rides on the envelope. */
  'installation.mcp-reply-limit-configured': mcpReplyLimitConfiguredPayloadSchema,
  /** ADR-0156 §10: a TENANT_ADMIN changed the maximum of modifications per agent per hour that MCP clients may make; the actor rides on the envelope. */
  'installation.mcp-action-limit-configured': mcpActionLimitConfiguredPayloadSchema,
  /** ADR-0131 §4: a TENANT_ADMIN turned the personal access tokens on or off; the actor rides on the envelope. */
  'installation.personal-access-tokens-configured': z.strictObject({ enabled: z.boolean() }),
  /** ADR-0140 §5: a TENANT_ADMIN turned the direct messages of Slack on or off; the actor rides on the envelope. */
  'installation.slack-direct-messages-changed': z.strictObject({ enabled: z.boolean() }),
  /** ADR-0107 §22: a TENANT_ADMIN changed the organization's widget appearance; no option rides on it (configuration the store keeps), the actor on the envelope. */
  'installation.widget-appearance-configured': z.strictObject({}),
  /** ADR-0163 §4: a TENANT_ADMIN changed the organization's brand: which options, never the values; the actor on the envelope. */
  'installation.brand-configured': z.strictObject({ options: z.array(brandOptionSchema).min(1) }),
  /** ADR-0163 §4: a TENANT_ADMIN changed the organization's public pages: which options, never the values nor a text. */
  'installation.public-pages-configured': z.strictObject({ options: z.array(publicPageOptionSchema).min(1) }),
} as const;
