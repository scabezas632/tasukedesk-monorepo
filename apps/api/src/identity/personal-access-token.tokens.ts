export const PERSONAL_ACCESS_TOKEN_MODEL = Symbol('PersonalAccessTokenModel');
export const PERSONAL_ACCESS_TOKEN_REPOSITORY = Symbol('PersonalAccessTokenRepository');
/** `MongoPersonalAccessTokenReader`: the read side of the tokens (the list of an agent's own and the list of the administrator; never the hash of a secret). */
export const PERSONAL_ACCESS_TOKEN_READER = Symbol('PersonalAccessTokenReader');
/** `CryptoPersonalAccessTokenSecrets`: token generation, hashing and constant-time comparison. */
export const PERSONAL_ACCESS_TOKEN_SECRETS = Symbol('PersonalAccessTokenSecrets');
/** `PersonalAccessTokenSwitch`: whether the organization has the tokens on, bound to the installation context's `PersonalAccessTokensSwitch` (ADR-0131 §4). */
export const PERSONAL_ACCESS_TOKEN_SWITCH = Symbol('PersonalAccessTokenSwitch');
