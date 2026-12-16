import type {
  IntegrationContentSetting, IntegrationSettings, McpActionLimitSetting, McpActionLimitSettings, McpClientsSetting, McpActionsDelegationSetting, McpContentDelegationSetting, McpReplyLimitSetting, PersonalAccessTokensSetting, SlackDirectMessagesSetting,
} from '../../src/installation/application/ports/integration-settings.js';
import type { McpClientEntry } from '../../src/installation/application/mcp-client.js';

/** `IntegrationSettings` of one organization in memory: each setting is its own value with its own instant and author, as the Mongo subdocuments are. */
export class InMemoryIntegrationSettings implements IntegrationSettings, McpActionLimitSettings {
  setting: IntegrationContentSetting | undefined;
  clients: McpClientsSetting | undefined;
  delegation: McpContentDelegationSetting | undefined;
  actionsDelegation: McpActionsDelegationSetting | undefined;
  replyLimit: McpReplyLimitSetting | undefined;
  actionLimit: McpActionLimitSetting | undefined;
  personalAccessTokensSetting: PersonalAccessTokensSetting | undefined;
  slackDirectMessagesSetting: SlackDirectMessagesSetting | undefined;

  contentInIntegrations(): Promise<IntegrationContentSetting | undefined> {
    return Promise.resolve(this.setting);
  }

  configureContentInIntegrations(enabled: boolean, at: Date, agentId: string): Promise<void> {
    this.setting = { enabled, updatedAt: at, updatedBy: agentId };
    return Promise.resolve();
  }

  mcpClients(): Promise<McpClientsSetting | undefined> {
    return Promise.resolve(this.clients);
  }

  configureMcpClients(clients: readonly McpClientEntry[], at: Date, agentId: string): Promise<void> {
    this.clients = { clients: clients.map((entry) => ({ ...entry })), updatedAt: at, updatedBy: agentId };
    return Promise.resolve();
  }

  mcpContentDelegation(): Promise<McpContentDelegationSetting | undefined> {
    return Promise.resolve(this.delegation);
  }

  configureMcpContentDelegation(value: boolean, at: Date, agentId: string): Promise<void> {
    this.delegation = { value, updatedAt: at, updatedBy: agentId };
    return Promise.resolve();
  }

  mcpActionsDelegation(): Promise<McpActionsDelegationSetting | undefined> {
    return Promise.resolve(this.actionsDelegation);
  }

  configureMcpActionsDelegation(value: boolean, at: Date, agentId: string): Promise<void> {
    this.actionsDelegation = { value, updatedAt: at, updatedBy: agentId };
    return Promise.resolve();
  }

  mcpReplyLimit(): Promise<McpReplyLimitSetting | undefined> {
    return Promise.resolve(this.replyLimit);
  }

  configureMcpReplyLimit(value: number, at: Date, agentId: string): Promise<void> {
    this.replyLimit = { value, updatedAt: at, updatedBy: agentId };
    return Promise.resolve();
  }

  mcpActionLimit(): Promise<McpActionLimitSetting | undefined> {
    return Promise.resolve(this.actionLimit);
  }

  configureMcpActionLimit(value: number, at: Date, agentId: string): Promise<void> {
    this.actionLimit = { value, updatedAt: at, updatedBy: agentId };
    return Promise.resolve();
  }

  personalAccessTokens(): Promise<PersonalAccessTokensSetting | undefined> {
    return Promise.resolve(this.personalAccessTokensSetting);
  }

  configurePersonalAccessTokens(enabled: boolean, at: Date, agentId: string): Promise<void> {
    this.personalAccessTokensSetting = { enabled, updatedAt: at, updatedBy: agentId };
    return Promise.resolve();
  }

  slackDirectMessages(): Promise<SlackDirectMessagesSetting | undefined> {
    return Promise.resolve(this.slackDirectMessagesSetting);
  }

  configureSlackDirectMessages(enabled: boolean, at: Date, agentId: string): Promise<void> {
    this.slackDirectMessagesSetting = { enabled, updatedAt: at, updatedBy: agentId };
    return Promise.resolve();
  }
}
