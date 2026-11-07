import type { McpClientEntry } from '../mcp-client.js';

/** ADR-0070 §8: the message content in integrations of the organization as it is kept: the value, when and by whom it was last set. */
export interface IntegrationContentSetting {
  readonly enabled: boolean;
  readonly updatedAt: Date;
  readonly updatedBy: string;
}

/** ADR-0103 §6: the MCP clients the organization enabled, as kept: the list, when and by whom it was last set (a subdocument of its own). */
export interface McpClientsSetting {
  readonly clients: readonly McpClientEntry[];
  readonly updatedAt: Date;
  readonly updatedBy: string;
}

/**
 * Application port: the organization's integration settings (`integration_settings`, one document per organization, ADR-0070 §8). Ids, flags and instants only.
 * `undefined`: the organization never set it, which reads as off.
 */
export interface IntegrationSettings {
  contentInIntegrations(): Promise<IntegrationContentSetting | undefined>;
  configureContentInIntegrations(enabled: boolean, at: Date, agentId: string): Promise<void>;
  /** ADR-0103 §6: `undefined` while the organization never set it, which enables no client. */
  mcpClients(): Promise<McpClientsSetting | undefined>;
  /** Replaces the list and its own instant and author; never touches another setting of the document. */
  configureMcpClients(clients: readonly McpClientEntry[], at: Date, agentId: string): Promise<void>;
}
