/** ADR-0070 §8: the message content in integrations of the organization as it is kept: the value, when and by whom it was last set. */
export interface IntegrationContentSetting {
  readonly enabled: boolean;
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
}
