/** Injection tokens of the Slack context (ADR-0054; wiring only). */
/** `InstallationSlackApp`: the tokens saved from the panel, unsealed in memory; what the Web API and Socket Mode adapters read. */
export const INSTALLATION_SLACK_APP = Symbol('InstallationSlackApp');
/** `SlackWebClients`: the SDK's Web API clients, built for a token. */
export const SLACK_WEB_CLIENTS = Symbol('SlackWebClients');
/** `SlackTokenVerifier`: asks Slack whether pasted tokens work. */
export const SLACK_TOKEN_VERIFIER = Symbol('SlackTokenVerifier');
/** `SlackConnectionSupervisor`: keeps the one Socket Mode connection in the replica that holds the lease (ADR-0054 §4). */
export const SLACK_CONNECTION_SUPERVISOR = Symbol('SlackConnectionSupervisor');
/** `SlackEnvelopeSink`: where each envelope goes before it is acknowledged (the inbox, then the translator into use cases, SP-19). */
export const SLACK_ENVELOPE_SINK = Symbol('SlackEnvelopeSink');
/** `SlackChannelDirectory`: the channels the bot is a member of (Web API). */
export const SLACK_CHANNEL_DIRECTORY = Symbol('SlackChannelDirectory');
/** `SlackChannelBindings`: the channel chosen for each product, team and the triage queue (`slack_channel_bindings`). */
export const SLACK_CHANNEL_BINDINGS = Symbol('SlackChannelBindings');
/** `SlackTargetDirectory`: the products and teams of the organization, through the products context. */
export const SLACK_TEAM_PRODUCTS = Symbol('SlackTeamProducts');
/** `TicketDigests`: what a thread may say of a ticket, read through the stores of the other contexts. */
export const SLACK_TICKET_DIGESTS = Symbol('SlackTicketDigests');
/** `SlackThreadEventsHandler`: the consumer of the ticketing events a thread follows. */
export const SLACK_THREAD_EVENTS = Symbol('SlackThreadEvents');
/** `SlackThreadUpdateTaskHandler`: the scheduler's handler of `slack.post-thread-update`. */
export const SLACK_THREAD_UPDATE_TASKS = Symbol('SlackThreadUpdateTasks');
/** `SlackThreadOrder`: how far the numbered events of each ticket's thread reached the thread consumer (D32). */
export const SLACK_THREAD_ORDER = Symbol('SlackThreadOrder');
/** `SlackNoteEchoes`: the notes written from a Slack thread, not mirrored back into their channel (SP-19). */
export const SLACK_NOTE_ECHOES = Symbol('SlackNoteEchoes');
/** `SlackInboundUseCases`: the use cases what comes in from Slack reaches (SP-19), the same as the panel's. */
export const SLACK_USE_CASES = Symbol('SlackUseCases');
/** `PublishSlackHome`: the Home tab of a Slack user, read as their agent and published (ADR-0074). */
export const SLACK_HOME = Symbol('SlackHome');
/** ADR-0074 §5: `SlackHomeViewers`, who opened the Home lately. */
export const SLACK_HOME_VIEWERS = Symbol('SlackHomeViewers');
/** ADR-0074 §5: the pace of `views.publish` (`HomePublishPace`), one per process. */
export const SLACK_HOME_PACE = Symbol('SlackHomePace');
/** ADR-0074 §5: the handler of `slack.refresh-home`. */
export const SLACK_HOME_REFRESH_TASKS = Symbol('SlackHomeRefreshTasks');
/** ADR-0074 §5: `SlackHomeRefresher`, the consumer of the facts that change someone's Home. */
export const SLACK_HOME_REFRESHER = Symbol('SlackHomeRefresher');
/** ADR-0140 §3: `SlackDirectMessageNotices`, the consumer of `notifications.agent-notified`. */
export const SLACK_DIRECT_MESSAGE_NOTICES = Symbol('SlackDirectMessageNotices');
/** ADR-0140 §3: the handler of `slack.post-direct-message`. */
export const SLACK_DIRECT_MESSAGE_TASKS = Symbol('SlackDirectMessageTasks');
/** ADR-0140 §3: `ChannelPace` of the direct messages, keyed by the Slack user's id, one per process. */
export const SLACK_DIRECT_MESSAGE_PACE = Symbol('SlackDirectMessagePace');
