import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { ed25519PrivateKeyOf } from '../jose-shared.js';

/** The staff-only audience of external agent tokens (ADR-0016, golden rule 10). */
export const AGENT_AUDIENCE = 'tasuke-agent';

/** Named in errors and logs (never its value). */
export const AGENT_TOKEN_SIGNING_KEY_VARIABLE = 'AGENT_TOKEN_SIGNING_KEY';

const VARIABLE = {
  providers: 'AGENT_IDENTITY_PROVIDERS',
  signingKey: AGENT_TOKEN_SIGNING_KEY_VARIABLE,
  keyId: 'AGENT_TOKEN_KEY_ID',
} as const;

/** HTTPS, or plain http for a provider running on this machine (local development). */
const isSecureOrLocalUrl = (value: string): boolean => {
  try {
    const { protocol, hostname } = new URL(value);
    return protocol === 'https:' || (protocol === 'http:' && (hostname === 'localhost' || hostname === '127.0.0.1'));
  } catch {
    return false;
  }
};
const secureUrl = z.string().max(2048).refine(isSecureOrLocalUrl);

const providerSchema = z.strictObject({
  name: z.string().regex(/^[a-z][a-z0-9-]{1,31}$/),
  issuer: secureUrl,
  jwksUri: secureUrl,
  audience: z.literal(AGENT_AUDIENCE),
});
const providersSchema = z
  .array(providerSchema)
  .max(10)
  .refine((list) => new Set(list.map((p) => p.name)).size === list.length && new Set(list.map((p) => p.issuer)).size === list.length);

const PKCS8_PEM = /^-----BEGIN PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PRIVATE KEY-----$/;
const keyIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);

export type AgentIdentityProviderConfig = z.infer<typeof providerSchema>;

export interface AgentAuthConfig {
  /** Empty: the token exchange is disabled. */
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
 * Providers: JSON array (`AGENT_IDENTITY_PROVIDERS`), empty or unset = exchange disabled. Key: `AGENT_TOKEN_SIGNING_KEY`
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
