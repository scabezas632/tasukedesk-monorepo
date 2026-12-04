export const AGENT_MODEL = Symbol('AgentModel');
export const AGENT_REPOSITORY = Symbol('AgentRepository');
/** `AgentDirectory` of ticketing: the display name of an agent, for the signature of a reply (ADR-0048 §8). */
export const TICKET_AGENT_DIRECTORY = Symbol('TicketAgentDirectory');
/** The Slack port `AgentNoticeProfiles` (ADR-0140 §3): the e-mail, language and notification preferences of an active agent, for a direct message. */
export const AGENT_NOTICE_PROFILES = Symbol('AgentNoticeProfiles');
/** `MongoAgentReader`: the read side of the agents (list and detail for the tenant admins). */
export const AGENT_READER = Symbol('AgentReader');
export const AGENT_BY_IDENTITY_QUERY = Symbol('AgentByIdentityQuery');
export const TEAM_MEMBERSHIP_READER = Symbol('TeamMembershipReader');
/** `ContactProfileReader`: what identity asks of the contacts context to tell a customer who they are (`GET /v1/me`). Bound to `CONTACT_PROFILE_DIRECTORY`. */
export const CONTACT_PROFILE_READER = Symbol('ContactProfileReader');
export const PRODUCT_EXISTENCE_QUERY = Symbol('ProductExistenceQuery');
/** `JoseAgentTokens`, or `undefined` when no signing key is configured. */
export const AGENT_TOKENS = Symbol('AgentTokens');
/** `JoseExternalTokenVerifier`: verifies a provider token against the providers of the organization of the sign-in (ADR-0046 §7). */
export const EXTERNAL_TOKEN_VERIFIER = Symbol('ExternalTokenVerifier');
/** `RateLimiter` of `POST /v1/auth/exchange` per client address: a brake that spends a unit per attempt and gets it back on a success (`ExchangeAddressBrake`; `InMemoryRateLimiter`, per process). */
export const EXCHANGE_ADDRESS_RATE_LIMITER = Symbol('ExchangeAddressRateLimiter');
/** F67: the per-address limit of the sign-in options, apart from the sign-in brake. */
export const SIGN_IN_OPTIONS_RATE_LIMITER = Symbol('SignInOptionsRateLimiter');
/** `RateLimiter` of `POST /v1/auth/exchange` per verified identity (provider + subject): the budget of each agent (`InMemoryRateLimiter`, per process). */
export const EXCHANGE_IDENTITY_RATE_LIMITER = Symbol('ExchangeIdentityRateLimiter');
/** The model of the sessions behind the panel BFF's refresh tokens (ADR-0040). */
export const AGENT_SESSION_MODEL = Symbol('AgentSessionModel');
export const AGENT_SESSION_REPOSITORY = Symbol('AgentSessionRepository');
/** `CryptoSessionTokens`: generation and hashing of refresh tokens. */
export const SESSION_TOKENS = Symbol('SessionTokens');
/** `RateLimiter` of the refreshes of one session (key: the session id; `InMemoryRateLimiter`, per process). */
export const SESSION_REFRESH_RATE_LIMITER = Symbol('SessionRefreshRateLimiter');
/** The model of the provider tokens that were already accepted (`agent_used_tokens`, TTL by their expiry). */
export const USED_TOKEN_MODEL = Symbol('UsedTokenModel');
/** `MongoUsedTokenStore`: single use of the tokens of the agent identity providers (A8). */
export const USED_TOKEN_STORE = Symbol('UsedTokenStore');
/** The model of the agent identity providers of the organizations (ADR-0046), through `TenantModels`. */
export const AGENT_IDENTITY_PROVIDER_MODEL = Symbol('AgentIdentityProviderModel');
/** `MongoAgentIdentityProviderRepository`: the providers of the organization of the work in progress. */
export const AGENT_IDENTITY_PROVIDER_REPOSITORY = Symbol('AgentIdentityProviderRepository');
/** `AgentAdmission`: what the token exchange and the opening of a session share to sign an agent in. */
export const AGENT_ADMISSION = Symbol('AgentAdmission');
/** The guarded fetch of everything an OIDC provider of an organization serves (discovery, token endpoint, key set): public addresses only, no redirect (ADR-0046 §9). Tests replace it. */
export const OIDC_FETCH = Symbol('OidcFetch');
/** The installation's guarded fetch (F38): what an OIDC provider of the environment serves, https or loopback http, no redirect. Tests replace it with `OIDC_FETCH`'s. */
export const OIDC_INSTALLATION_FETCH = Symbol('OidcInstallationFetch');
/** `GuardedProviderDiscovery`: reads the discovery document of an OIDC provider's issuer. */
export const PROVIDER_DISCOVERY = Symbol('ProviderDiscovery');
/** The model of the sign-ins through an OIDC provider in progress (`agent_sign_in_attempts`, directory database, TTL by their expiry). */
export const SIGN_IN_ATTEMPT_MODEL = Symbol('SignInAttemptModel');
/** `MongoSignInAttemptStore`: the attempts in progress, used once. */
export const SIGN_IN_ATTEMPT_STORE = Symbol('SignInAttemptStore');
/** `CryptoSignInSecrets`: state, nonce and PKCE verifier, and their digests. */
export const SIGN_IN_SECRETS = Symbol('SignInSecrets');
/** Enters the organization of a sign-in attempt through the global directory. */
export const SIGN_IN_TENANT = Symbol('SignInTenant');
/** `GuardedOidcTokenClient`: redeems an authorization code at the provider's token endpoint. */
export const OIDC_TOKEN_CLIENT = Symbol('OidcTokenClient');
/** `JoseIdTokenVerifier`: verifies the ID token of an OIDC provider. */
export const ID_TOKEN_VERIFIER = Symbol('IdTokenVerifier');
/** `RsaClientKeyFactory`: the key pairs of `private_key_jwt` (ADR-0046 §3), their private half sealed. */
export const CLIENT_KEY_FACTORY = Symbol('ClientKeyFactory');
/** ADR-0052 §4: the setup codes of unclaimed installations (`MongoSetupCodeStore`, directory database) and their Mongoose model. */
export const SETUP_CODE_MODEL = Symbol('SetupCodeModel');
export const SETUP_CODE_STORE = Symbol('SetupCodeStore');
/** `CryptoSetupCodeSecrets`: generates the codes and their digests. */
export const SETUP_CODE_SECRETS = Symbol('SetupCodeSecrets');
/** The per-address limit of the sign-in starts that bring a setup code. */
export const SETUP_CODE_RATE_LIMITER = Symbol('SetupCodeRateLimiter');
/** `{ offerAtBoot }`: whether the boot offers a setup code to an organization without an administrator (always in production; the tests choose). */
export const SETUP_CODE_CONFIG = Symbol('SetupCodeConfig');
/** `SetupCodeCheck` in single mode, `undefined` in hosted mode (which accepts no code). */
export const SETUP_CODE_CHECK = Symbol('SetupCodeCheck');
/** The ticketing port `InternalSenderDirectory` (ADR-0048 §4). */
export const TICKET_INTERNAL_SENDER_DIRECTORY = Symbol('TicketInternalSenderDirectory');
/** ADR-0069: the agent invitations (`MongoAgentInvitationStore`, tenant-scoped) and their Mongoose model. */
export const AGENT_INVITATION_MODEL = Symbol('AgentInvitationModel');
export const AGENT_INVITATION_STORE = Symbol('AgentInvitationStore');
/** ADR-0069 §8: the per-address limit of the sign-in starts that bring an agent invitation. */
export const INVITATION_RATE_LIMITER = Symbol('InvitationRateLimiter');

/** `AgentActors` (shared): the actor an agent acts as now, for work done later on its behalf (ADR-0076 §2). */
export const AGENT_ACTORS = Symbol('AgentActors');

// ADR-0102 §2, §9: the agent's image, its store and its cleanup.
export const AGENT_AVATAR_STORE = Symbol('AgentAvatarStore');
export const AVATAR_IMAGE_NORMALIZER = Symbol('AvatarImageNormalizer');
export const PROVIDER_PICTURE_FETCHER = Symbol('ProviderPictureFetcher');
export const AGENT_AVATAR_CLEANUPS = Symbol('AgentAvatarCleanups');

/** ADR-0102 §4.2: when each linked identity last signed in, kept apart from the agent. */
export const AGENT_SIGN_INS = Symbol('AgentSignIns');
