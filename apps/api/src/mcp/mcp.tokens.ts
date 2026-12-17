/** `McpToolServer`: the common read-only tool layer (ADR-0103 §1), for the gates of slices 2 and 3c to hand calls to. */
export const MCP_TOOL_SERVER = Symbol('McpToolServer');
/** `SlackbotGate` (ADR-0077 §5): the verifier of `POST /v1/mcp/slack`. */
export const SLACKBOT_GATE = Symbol('SlackbotGate');
/** `RateLimiter` of the Slackbot gate, per agent (ADR-0103 §8): in this process until the shared Mongo limiter exists. */
export const MCP_SLACK_RATE_LIMITER = Symbol('McpSlackRateLimiter');
/** `TicketFactsReader` (ADR-0103 §1): the shared reader of ticket facts, on the ticketing side. */
export const TICKET_FACTS_READER = Symbol('TicketFactsReader');
/** `TicketDataReader` (ADR-0104 §2): the reader of the ticket data (tags and shared custom field values), on the ticketing side. */
export const TICKET_DATA_READER = Symbol('TicketDataReader');
/** The Mongoose model of `mcp_signing_key_rings` (ADR-0103 §3, Firma), among the tenants' models. */
export const MCP_SIGNING_KEY_RING_MODEL = Symbol('McpSigningKeyRingModel');
/** `McpSigningKeyRingRepository`: the MCP key ring of the organization of the context. */
export const MCP_SIGNING_KEY_RING_REPOSITORY = Symbol('McpSigningKeyRingRepository');
/** `JoseMcpAccessTokens`: the `McpAccessTokenSigner` and `McpAccessTokenVerifier` of the authorization server (slice 3b) and the `/v1/mcp` gate (slice 3c). */
export const MCP_ACCESS_TOKENS = Symbol('McpAccessTokens');
/** `RateLimiter` per client address of `/v1/oauth/authorize` (ADR-0103 §8: per address only there). */
export const MCP_OAUTH_ADDRESS_RATE_LIMITER = Symbol('McpOAuthAddressRateLimiter');
/** `RateLimiter` per client address of the metadata (the authorization server's, and the PRM from slice 3c), with a budget of its own (decided 2026-11-08). */
export const MCP_OAUTH_METADATA_RATE_LIMITER = Symbol('McpOAuthMetadataRateLimiter');
/** The Mongoose model of `mcp_authorization_transactions`, in the directory database (ADR-0103 §2). */
export const MCP_AUTHORIZATION_TRANSACTION_MODEL = Symbol('McpAuthorizationTransactionModel');
/** The Mongoose model of `mcp_authorization_codes`, among the tenants' models (ADR-0103 §4). */
export const MCP_AUTHORIZATION_CODE_MODEL = Symbol('McpAuthorizationCodeModel');
/** The Mongoose model of `mcp_grants`, among the tenants' models (ADR-0103 §3, §7). */
export const MCP_GRANT_MODEL = Symbol('McpGrantModel');
/** `McpGrantRepository`: the MCP grants of the organization of the context. */
export const MCP_GRANT_REPOSITORY = Symbol('McpGrantRepository');
/** `RateLimiter` per client and agent of `/v1/oauth/token` (ADR-0103 §8). */
export const MCP_TOKEN_RATE_LIMITER = Symbol('McpTokenRateLimiter');

/** ADR-0103 §8: the model of the windows of the rate limiters shared by the replicas (`rate_limit_windows`, directory database). */
export const MCP_RATE_LIMIT_WINDOW_MODEL = Symbol('McpRateLimitWindowModel');
/** `McpOAuthGate` (ADR-0103 §3, §4, §8): the gate of `POST /v1/mcp` for Claude and the OAuth clients to come. */
export const MCP_OAUTH_GATE = Symbol('McpOAuthGate');
/** `RateLimiter` of `POST /v1/mcp`, per agent (ADR-0103 §8), shared by every replica. */
export const MCP_OAUTH_GATE_RATE_LIMITER = Symbol('McpOAuthGateRateLimiter');

/** The Mongoose model of `mcp_attachment_downloads`, among the tenants' models (ADR-0157 §5). */
export const MCP_ATTACHMENT_DOWNLOAD_LINK_MODEL = Symbol('McpAttachmentDownloadLinkModel');
/** `McpAttachmentDownloadLinkStore`: the single-use download links of the organization of the context. */
export const MCP_ATTACHMENT_DOWNLOAD_LINKS = Symbol('McpAttachmentDownloadLinks');
/** `McpDownloadTokens`: draws and reads the tokens of the download links. */
export const MCP_DOWNLOAD_TOKENS = Symbol('McpDownloadTokens');
/** `McpAttachmentRecheck` (ADR-0157 §5): the conditions of §2 asked again when a link is used. Fail closed until `get_attachment` provides it. */
export const MCP_ATTACHMENT_RECHECK = Symbol('McpAttachmentRecheck');
