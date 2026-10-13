/** Injection tokens of the Slack context (ADR-0054; wiring only). */
/** `InstallationSlackApp`: the tokens saved from the panel, unsealed in memory; what the Web API and Socket Mode adapters read. */
export const INSTALLATION_SLACK_APP = Symbol('InstallationSlackApp');
/** `SlackWebClients`: the SDK's Web API clients, built for a token. */
export const SLACK_WEB_CLIENTS = Symbol('SlackWebClients');
/** `SlackTokenVerifier`: asks Slack whether pasted tokens work. */
export const SLACK_TOKEN_VERIFIER = Symbol('SlackTokenVerifier');
/** `SlackConnectionSupervisor`: keeps the one Socket Mode connection in the replica that holds the lease (ADR-0054 §4). */
export const SLACK_CONNECTION_SUPERVISOR = Symbol('SlackConnectionSupervisor');
/** `SlackEnvelopeSink`: where each envelope goes before it is acknowledged (SP-18: nowhere; SP-19: the inbox and the translator). */
export const SLACK_ENVELOPE_SINK = Symbol('SlackEnvelopeSink');
