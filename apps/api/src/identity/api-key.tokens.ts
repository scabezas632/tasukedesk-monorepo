export const API_KEY_MODEL = Symbol('ApiKeyModel');
export const API_KEY_REPOSITORY = Symbol('ApiKeyRepository');
/** `MongoApiKeyReader`: the read side of the API keys (the list for the platform admins; never the hash of a secret). */
export const API_KEY_READER = Symbol('ApiKeyReader');
/** `CryptoApiKeySecrets`: key generation, hashing and constant-time comparison. */
export const API_KEY_SECRETS = Symbol('ApiKeySecrets');
