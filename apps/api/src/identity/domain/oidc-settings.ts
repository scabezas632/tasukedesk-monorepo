/** How Tasuke authenticates to the token endpoint of an OIDC provider (ADR-0046 §3): `private_key_jwt` where the provider takes it, a client secret otherwise. Values as OIDC names them. */
export const ClientAuthMethod = {
  CLIENT_SECRET_BASIC: 'client_secret_basic',
  CLIENT_SECRET_POST: 'client_secret_post',
  PRIVATE_KEY_JWT: 'private_key_jwt',
} as const;
export type ClientAuthMethod = (typeof ClientAuthMethod)[keyof typeof ClientAuthMethod];

/** Where an OIDC provider signs people in, redeems codes and publishes its keys: read from its discovery document, https on public DNS names (§9). */
export interface ProviderEndpoints {
  readonly authorizationEndpoint: string;
  readonly tokenEndpoint: string;
  readonly jwksUri: string;
}
