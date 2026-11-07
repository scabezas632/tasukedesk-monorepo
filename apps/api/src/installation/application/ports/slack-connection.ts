/**
 * Application port: whether the installation has a Slack app connected now (ADR-0037: Slack is optional). Read by the MCP clients setting, because Slackbot
 * needs it (ADR-0077 §8, ADR-0103 §6). The Slack context implements it, so the installation context never imports Slack. Never true in hosted mode, where
 * the panel cannot connect a Slack app (ADR-0054 §7).
 */
export interface SlackConnection {
  isConnected(): Promise<boolean>;
  /** ADR-0077 §5: whether the connected app has its signing secret saved, without which Slackbot's requests cannot be verified. False when not connected. */
  hasSigningSecret(): Promise<boolean>;
}
