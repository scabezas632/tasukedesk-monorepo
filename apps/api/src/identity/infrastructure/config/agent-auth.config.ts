import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { BRIDGE_AUDIENCE, BRIDGE_MAX_TOKEN_AGE_SECONDS, isSecureOrLoopbackUrl, MAX_ENVIRONMENT_TOKEN_AGE_SECONDS, PROVIDER_SLUG } from '../../domain/agent-identity-provider.js';
import { ed25519PrivateKeyOf } from '../jose-shared.js';

/** The staff-only audience of external agent tokens (ADR-0016, golden rule 10). */
export const AGENT_AUDIENCE = BRIDGE_AUDIENCE;

/** Named in errors and logs (never its value). */
export const AGENT_TOKEN_SIGNING_KEY_VARIABLE = 'AGENT_TOKEN_SIGNING_KEY';

/** Named in errors and logs (never its value: it holds the providers' URLs). */
export const AGENT_IDENTITY_PROVIDERS_VARIABLE = 'AGENT_IDENTITY_PROVIDERS';

const VARIABLE = {
  providers: AGENT_IDENTITY_PROVIDERS_VARIABLE,
  signingKey: AGENT_TOKEN_SIGNING_KEY_VARIABLE,
  keyId: 'AGENT_TOKEN_KEY_ID',
} as const;

/** HTTPS, or plain http for a provider running on this machine (local development): the URL rule of the installation's own providers (ADR-0046 §9). */
const secureUrl = z.string().max(2048).refine(isSecureOrLoopbackUrl);

/** What a bridge token must be unless the provider says otherwise (A8): single use (it carries a `jti`, which the API remembers) and issued for at most a minute. */
export const DEFAULT_MAX_TOKEN_AGE_SECONDS = BRIDGE_MAX_TOKEN_AGE_SECONDS;
const MAX_CONFIGURABLE_TOKEN_AGE_SECONDS = MAX_ENVIRONMENT_TOKEN_AGE_SECONDS;

const providerSchema = z.strictObject({
  name: z.string().regex(PROVIDER_SLUG),
  issuer: secureUrl,
  jwksUri: secureUrl,
  audience: z.literal(AGENT_AUDIENCE),
  /** Default true. `false` only for a provider whose tokens have no `jti` (an OIDC ID token, for example Google's): it then relies on `maxTokenAgeSeconds` alone. */
  requireJti: z.boolean().optional(),
  /** Default 60. The most a token may live (`exp - iat`); an OIDC ID token of about an hour is configured with 3600. A token without `iat` is refused. */
  maxTokenAgeSeconds: z.number().int().min(1).max(MAX_CONFIGURABLE_TOKEN_AGE_SECONDS).optional(),
});
const providersSchema = z
  .array(providerSchema)
  .max(10)
  .refine((list) => new Set(list.map((p) => p.name)).size === list.length && new Set(list.map((p) => p.issuer)).size === list.length);

const PKCS8_PEM = /^-----BEGIN PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PRIVATE KEY-----$/;
const keyIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);

export type AgentIdentityProviderConfig = z.infer<typeof providerSchema>;

/** The token rules of a provider with the defaults applied. */
export function providerSettings(provider: AgentIdentityProviderConfig): { readonly requireJti: boolean; readonly maxTokenAgeSeconds: number } {
  return { requireJti: provider.requireJti ?? true, maxTokenAgeSeconds: provider.maxTokenAgeSeconds ?? DEFAULT_MAX_TOKEN_AGE_SECONDS };
}

export interface AgentAuthConfig {
  /** The installation's providers: in single mode, those of the default tenant (ADR-0046 §10). Empty: the organizations configure their own. */
  readonly providers: readonly AgentIdentityProviderConfig[];
  /** Ed25519 key that signs (and, through its public half, verifies) the Tasuke agent tokens. */
  readonly tokenKey?: { readonly privateKeyPem: string; readonly keyId: string };
}

const read = (env: NodeJS.ProcessEnv, name: string): string | undefined => {
  const value = env[name]?.trim();
  return value === undefined || value === '' ? undefined : value;
};

/** The variable names whose flag is set, in order. */
const named = (...flags: ReadonlyArray<readonly [boolean, string]>): string[] => flags.filter(([flag]) => flag).map(([, name]) => name);

function parseProviders(raw: string | undefined): readonly AgentIdentityProviderConfig[] {
  if (raw === undefined) return [];
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new InvalidEnvironmentError([VARIABLE.providers]); // never the JSON: it holds the provider URLs
  }
  const parsed = providersSchema.safeParse(json);
  if (!parsed.success) throw new InvalidEnvironmentError([VARIABLE.providers]);
  return parsed.data;
}

/**
 * Providers: JSON array (`AGENT_IDENTITY_PROVIDERS`), empty or unset = none of the installation's own (ADR-0046 §10). Key: `AGENT_TOKEN_SIGNING_KEY`
 * (an Ed25519 PKCS8 PEM that must import as such, newlines may be written as `\n`) and `AGENT_TOKEN_KEY_ID` go together, and are required when a provider
 * is configured. Errors name variables only: a value can be a key.
 */
export function parseAgentAuthEnv(env: NodeJS.ProcessEnv): AgentAuthConfig {
  const providers = parseProviders(read(env, VARIABLE.providers));
  const pem = read(env, VARIABLE.signingKey)?.replaceAll('\\n', '\n');
  const keyId = read(env, VARIABLE.keyId);
  const missing = named([pem === undefined, VARIABLE.signingKey], [keyId === undefined, VARIABLE.keyId]);
  if (missing.length === 2 && providers.length === 0) return { providers };
  if (missing.length > 0) throw new InvalidEnvironmentError(missing);
  if (pem === undefined || keyId === undefined) throw new InvalidEnvironmentError(missing); // narrows for the compiler
  const invalid = named([!PKCS8_PEM.test(pem) || ed25519PrivateKeyOf(pem) === undefined, VARIABLE.signingKey], [!keyIdSchema.safeParse(keyId).success, VARIABLE.keyId]);
  if (invalid.length > 0) throw new InvalidEnvironmentError(invalid);
  return { providers, tokenKey: { privateKeyPem: pem, keyId } };
}

/** Typed `agentAuth` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const agentAuthConfig = registerAs('agentAuth', (): AgentAuthConfig => parseAgentAuthEnv(process.env));
