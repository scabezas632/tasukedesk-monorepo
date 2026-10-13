/** Injection tokens of the Slack context (ADR-0054; wiring only). */
/** `InstallationSlackApp`: the tokens saved from the panel, unsealed in memory; what the Web API and Socket Mode adapters read. */
export const INSTALLATION_SLACK_APP = Symbol('InstallationSlackApp');
/** `SlackWebClients`: the SDK's Web API clients, built for a token. */
export const SLACK_WEB_CLIENTS = Symbol('SlackWebClients');
/** `SlackTokenVerifier`: asks Slack whether pasted tokens work. */
export const SLACK_TOKEN_VERIFIER = Symbol('SlackTokenVerifier');
