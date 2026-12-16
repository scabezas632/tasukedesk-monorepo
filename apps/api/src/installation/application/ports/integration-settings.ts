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

/** ADR-0104 §7: whether a PRODUCT_ADMIN may turn the MCP content of their products on and off, as kept: the value, when and by whom it was last set. */
export interface McpContentDelegationSetting {
  readonly value: boolean;
  readonly updatedAt: Date;
  readonly updatedBy: string;
}

/** ADR-0153 §5: whether a PRODUCT_ADMIN may turn the MCP actions of their products on and off, as kept: the value, when and by whom it was last set. */
export interface McpActionsDelegationSetting {
  readonly value: boolean;
  readonly updatedAt: Date;
  readonly updatedBy: string;
}

/** ADR-0153 §7: the maximum of replies per agent per hour, as kept: the value, when and by whom it was last set. */
export interface McpReplyLimitSetting {
  readonly value: number;
  readonly updatedAt: Date;
  readonly updatedBy: string;
}

/** ADR-0156 §10: the maximum of modifications per agent per hour, as kept: the value, when and by whom it was last set. */
export interface McpActionLimitSetting {
  readonly value: number;
  readonly updatedAt: Date;
  readonly updatedBy: string;
}

/** ADR-0131 §4: whether the organization lets its agents create personal access tokens (and lets the tokens authenticate), as kept: the value, when and by whom it was last set. */
export interface PersonalAccessTokensSetting {
  readonly enabled: boolean;
  readonly updatedAt: Date;
  readonly updatedBy: string;
}

/** ADR-0140 §5: whether the organization turned on the direct messages of Slack («Mensajes directos»), as kept: the value, when and by whom it was last set. */
export interface SlackDirectMessagesSetting {
  readonly enabled: boolean;
  readonly updatedAt: Date;
  readonly updatedBy: string;
}

/** ADR-0140 §5: the part of the settings the «Mensajes directos» switch reads and writes. */
export interface SlackDirectMessagesSettings {
  /** `undefined` while the organization never set it, which reads as off. */
  slackDirectMessages(): Promise<SlackDirectMessagesSetting | undefined>;
  /** Replaces the flag and its own instant and author; never touches another setting of the document. */
  configureSlackDirectMessages(enabled: boolean, at: Date, agentId: string): Promise<void>;
}

/**
 * Application port: the organization's integration settings (`integration_settings`, one document per organization, ADR-0070 §8). Ids, flags and instants only.
 * `undefined`: the organization never set it, which reads as off.
 */
export interface IntegrationSettings extends SlackDirectMessagesSettings {
  contentInIntegrations(): Promise<IntegrationContentSetting | undefined>;
  configureContentInIntegrations(enabled: boolean, at: Date, agentId: string): Promise<void>;
  /** ADR-0103 §6: `undefined` while the organization never set it, which enables no client. */
  mcpClients(): Promise<McpClientsSetting | undefined>;
  /** Replaces the list and its own instant and author; never touches another setting of the document. */
  configureMcpClients(clients: readonly McpClientEntry[], at: Date, agentId: string): Promise<void>;
  /** ADR-0104 §7: `mcpContentByProductAdmins`, `undefined` while the organization never set it, which reads as off. */
  mcpContentDelegation(): Promise<McpContentDelegationSetting | undefined>;
  /** Replaces the flag and its own instant and author; never touches another setting of the document. */
  configureMcpContentDelegation(value: boolean, at: Date, agentId: string): Promise<void>;
  /** ADR-0153 §5: `mcpActionsByProductAdmins`, `undefined` while the organization never set it, which reads as off. */
  mcpActionsDelegation(): Promise<McpActionsDelegationSetting | undefined>;
  /** Replaces the flag and its own instant and author; never touches another setting of the document. */
  configureMcpActionsDelegation(value: boolean, at: Date, agentId: string): Promise<void>;
  /** ADR-0153 §7: `mcpReplyLimitPerHour`, `undefined` while the organization never set it, which reads as the default (20). */
  mcpReplyLimit(): Promise<McpReplyLimitSetting | undefined>;
  /** Replaces the limit and its own instant and author; never touches another setting of the document. */
  configureMcpReplyLimit(value: number, at: Date, agentId: string): Promise<void>;
  /** ADR-0131 §4: `undefined` while the organization never set it, which reads as off. */
  personalAccessTokens(): Promise<PersonalAccessTokensSetting | undefined>;
  /** Replaces the flag and its own instant and author; never touches another setting of the document. */
  configurePersonalAccessTokens(enabled: boolean, at: Date, agentId: string): Promise<void>;
}

/**
 * ADR-0156 §10: the organization's limit of modifications per agent per hour, a setting of the same document as `IntegrationSettings` (the Mongo adapter
 * implements both) with a port of its own: it is read and changed only by the action limit use cases.
 */
export interface McpActionLimitSettings {
  /** `mcpActionLimitPerHour`, `undefined` while the organization never set it, which reads as the default (60). */
  mcpActionLimit(): Promise<McpActionLimitSetting | undefined>;
  /** Replaces the limit and its own instant and author; never touches another setting of the document (the reply limit included). */
  configureMcpActionLimit(value: number, at: Date, agentId: string): Promise<void>;
}
