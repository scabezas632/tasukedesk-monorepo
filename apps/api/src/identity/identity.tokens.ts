export const AGENT_MODEL = Symbol('AgentModel');
export const AGENT_REPOSITORY = Symbol('AgentRepository');
/** `MongoAgentReader`: the read side of the agents (list and detail for the platform admins). */
export const AGENT_READER = Symbol('AgentReader');
export const AGENT_BY_IDENTITY_QUERY = Symbol('AgentByIdentityQuery');
export const TEAM_MEMBERSHIP_READER = Symbol('TeamMembershipReader');
/** `ContactProfileReader`: what identity asks of the contacts context to tell a customer who they are (`GET /v1/me`). Bound to `CONTACT_PROFILE_DIRECTORY`. */
export const CONTACT_PROFILE_READER = Symbol('ContactProfileReader');
export const PRODUCT_EXISTENCE_QUERY = Symbol('ProductExistenceQuery');
/** `JoseAgentTokens`, or `undefined` when no signing key is configured. */
export const AGENT_TOKENS = Symbol('AgentTokens');
/** `JoseExternalTokenVerifier`, or `undefined` when no agent identity provider is configured. */
export const EXTERNAL_TOKEN_VERIFIER = Symbol('ExternalTokenVerifier');
/** `RateLimiter` of `POST /v1/auth/exchange`: how often one client may knock (`InMemoryRateLimiter`, per process). */
export const EXCHANGE_RATE_LIMITER = Symbol('ExchangeRateLimiter');
