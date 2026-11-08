/** `McpToolServer`: the common read-only tool layer (ADR-0103 §1), for the gates of slices 2 and 3c to hand calls to. */
export const MCP_TOOL_SERVER = Symbol('McpToolServer');
/** `SlackbotGate` (ADR-0077 §5): the verifier of `POST /v1/mcp/slack`. */
export const SLACKBOT_GATE = Symbol('SlackbotGate');
/** `RateLimiter` of the Slackbot gate, per agent (ADR-0103 §8): in this process until the shared Mongo limiter exists. */
export const MCP_SLACK_RATE_LIMITER = Symbol('McpSlackRateLimiter');
/** `TicketFactsReader` (ADR-0103 §1): the shared reader of ticket facts, on the ticketing side. */
export const TICKET_FACTS_READER = Symbol('TicketFactsReader');
/** The Mongoose model of `mcp_signing_key_rings` (ADR-0103 §3, Firma), among the tenants' models. */
export const MCP_SIGNING_KEY_RING_MODEL = Symbol('McpSigningKeyRingModel');
/** `McpSigningKeyRingRepository`: the MCP key ring of the organization of the context. */
export const MCP_SIGNING_KEY_RING_REPOSITORY = Symbol('McpSigningKeyRingRepository');
/** `JoseMcpAccessTokens`: the `McpAccessTokenSigner` and `McpAccessTokenVerifier` of the authorization server (slice 3b) and the `/v1/mcp` gate (slice 3c). */
export const MCP_ACCESS_TOKENS = Symbol('McpAccessTokens');
