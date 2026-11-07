import { registerAs } from '@nestjs/config';
import { z } from 'zod';
import { InvalidEnvironmentError } from '../../../config/env.js';
import { parsePublicUrlEnv } from '../../../config/public-url.config.js';
import { isTemplatePlaceholder } from '../../../config/template-placeholder.js';
import { BRIDGE_AUDIENCE, BRIDGE_MAX_TOKEN_AGE_SECONDS, isInstallationAccountManagementUrl, isOidcKind, isSecureOrLoopbackUrl, MAX_ACCOUNT_MANAGEMENT_URL_LENGTH, MAX_ENVIRONMENT_TOKEN_AGE_SECONDS, PROVIDER_SLUG } from '../../domain/agent-identity-provider.js';
import type { OidcKind } from '../../domain/agent-identity-provider.js';
import { GOOGLE_ISSUER, isGoogleIssuer, MAX_DOMAINS, MAX_REDIRECT_URIS } from '../../domain/oidc-settings.js';
import type { ClientSecretMethod } from '../../domain/oidc-settings.js';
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
/**
 * ADR-0102 §4.3: where the agent manages the account at the provider, under the domain's own rule for the installation (https, no credentials, capped). A blank
 * value is none, as the domain reads it: an entry copied from the template with the field left empty boots.
 */
const accountManagementUrl = z
  .string()
  .max(MAX_ACCOUNT_MANAGEMENT_URL_LENGTH)
  .transform((raw) => (raw.trim() === '' ? undefined : raw))
  .refine((raw) => raw === undefined || isInstallationAccountManagementUrl(raw));

/** What a bridge token must be unless the provider says otherwise (A8): single use (it carries a `jti`, which the API remembers) and issued for at most a minute. */
export const DEFAULT_MAX_TOKEN_AGE_SECONDS = BRIDGE_MAX_TOKEN_AGE_SECONDS;
const MAX_CONFIGURABLE_TOKEN_AGE_SECONDS = MAX_ENVIRONMENT_TOKEN_AGE_SECONDS;

const providerSchema = z.strictObject({
  /** Optional, and only BRIDGE: an entry without `kind` is a bridge, as every entry was before the OIDC kinds (F38). */
  kind: z.literal('BRIDGE').optional(),
  name: z.string().regex(PROVIDER_SLUG),
  issuer: secureUrl,
  jwksUri: secureUrl,
  audience: z.literal(AGENT_AUDIENCE),
  /** Default true. `false` only for a provider whose tokens have no `jti` (an OIDC ID token, for example Google's): it then relies on `maxTokenAgeSeconds` alone. */
  requireJti: z.boolean().optional(),
  /** Default 60. The most a token may live (`exp - iat`); an OIDC ID token of about an hour is configured with 3600. A token without `iat` is refused. */
  maxTokenAgeSeconds: z.number().int().min(1).max(MAX_CONFIGURABLE_TOKEN_AGE_SECONDS).optional(),
  /** F77, optional: what the login page shows for it. Absent: its name. */
  displayName: z.string().trim().min(1).max(100).optional(),
  /** F77, optional: where the login page sends the browser to sign in through it (public by nature). Absent: no button, as before. */
  ssoUrl: secureUrl.optional(),
  /** ADR-0102 §4.3, optional: where the agent manages the account at the provider (https only: the browser opens it). Absent: none. */
  accountManagementUrl: accountManagementUrl.optional(),
});
/** The name of the variable that holds an entry's client secret: the JSON names it, the secret itself never is in it (F38). */
const VARIABLE_NAME = /^[A-Z][A-Z0-9_]{0,63}$/;
const jitSchema = z.strictObject({ enabled: z.boolean(), allowedDomains: z.array(z.string().max(253)).max(MAX_DOMAINS) });
/** The fields an OIDC entry shares with a Google Workspace one. The domain checks the rest (the URL rule of the installation, domains, JIT) when the provider is seeded. */
const oidcFields = {
  name: z.string().regex(PROVIDER_SLUG),
  displayName: z.string().trim().min(1).max(100).optional(),
  clientId: z.string().trim().min(1).max(255),
  clientSecretVariable: z.string().regex(VARIABLE_NAME),
  /** Client secrets only: the environment cannot hold a key Tasuke generated (nobody could rotate it). */
  clientAuthMethod: z.enum(['client_secret_basic', 'client_secret_post']).optional(),
  /** ADR-0052 §2: optional when `PUBLIC_URL` is set, which then gives the panel's callback (`oidcCallbackOf`). */
  redirectUris: z.array(secureUrl).min(1).max(MAX_REDIRECT_URIS).optional(),
  jit: jitSchema.optional(),
  /** ADR-0102 §4.3, optional: where the agent manages the account at the provider (https only). Absent: none, or Google's for the Google kinds. */
  accountManagementUrl: accountManagementUrl.optional(),
};
/** F52: never Google's issuer: that is the kind GOOGLE or GOOGLE_WORKSPACE (ADR-0047). */
const oidcEntrySchema = z.strictObject({ kind: z.literal('OIDC'), issuer: secureUrl.refine((issuer) => !isGoogleIssuer(issuer)), ...oidcFields, allowedDomains: z.array(z.string().max(253)).max(MAX_DOMAINS).optional() });
/** Google's issuer is fixed (not configurable) and its `hd` restriction is required. */
const googleEntrySchema = z.strictObject({ kind: z.literal('GOOGLE_WORKSPACE'), ...oidcFields, allowedDomains: z.array(z.string().max(253)).min(1).max(MAX_DOMAINS) });
/** F70: why a GOOGLE entry with JIT on is refused, said in the boot error with the entry's position (a constant: never a value of the entry). */
const GOOGLE_JIT_REFUSAL = 'JIT is not available on GOOGLE; use GOOGLE_WORKSPACE or link identities by hand';
/** F52, ADR-0047: personal Google accounts: Google's issuer, no Workspace restriction, and never JIT (F60, F70). */
const personalGoogleEntrySchema = z
  .strictObject({ kind: z.literal('GOOGLE'), ...oidcFields })
  .refine((entry) => entry.jit?.enabled !== true, { message: GOOGLE_JIT_REFUSAL, path: ['jit'] });
const entrySchema = z.union([providerSchema, oidcEntrySchema, googleEntrySchema, personalGoogleEntrySchema]);
type RawEntry = z.infer<typeof entrySchema>;
type RawOidcEntry = Exclude<RawEntry, z.infer<typeof providerSchema>>;
/** F62: the OIDC kinds are the domain's (`isOidcKind`), never listed again here. */
const isOidcEntry = (entry: RawEntry): entry is RawOidcEntry => isOidcKind(entry.kind);
/** The Google kinds have no `issuer` field (their issuer is fixed): every other entry names its own. */
const issuerOfEntry = (entry: RawEntry): string => ('issuer' in entry ? entry.issuer : GOOGLE_ISSUER);
const providersSchema = z
  .array(entrySchema)
  .max(10)
  .refine((list) => new Set(list.map((p) => p.name)).size === list.length && new Set(list.map(issuerOfEntry)).size === list.length);

const PKCS8_PEM = /^-----BEGIN PRIVATE KEY-----\n[A-Za-z0-9+/=\n]+\n-----END PRIVATE KEY-----$/;
const keyIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,64}$/);

/** A bridge entry of `AGENT_IDENTITY_PROVIDERS`, exactly as written (the shape every stack already uses). */
export type BridgeProviderConfig = z.infer<typeof providerSchema>;

/** An OIDC or Google Workspace entry (F38), with its defaults applied and its client secret read from the variable it names. The secret is never logged. */
export interface OidcProviderConfig {
  readonly kind: OidcKind;
  readonly name: string;
  readonly displayName: string;
  readonly issuer: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly clientAuthMethod: ClientSecretMethod;
  readonly redirectUris: readonly string[];
  readonly allowedDomains: readonly string[];
  readonly jit: { readonly enabled: boolean; readonly allowedDomains: readonly string[] };
  readonly accountManagementUrl?: string;
}

export type AgentIdentityProviderConfig = BridgeProviderConfig | OidcProviderConfig;

export const isOidcProviderConfig = (provider: AgentIdentityProviderConfig): provider is OidcProviderConfig => isOidcKind(provider.kind);

/** The token rules of a provider with the defaults applied. */
export function providerSettings(provider: BridgeProviderConfig): { readonly requireJti: boolean; readonly maxTokenAgeSeconds: number } {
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

/** ADR-0052 §2: why an OIDC entry without `redirectUris` is refused, said in the boot error with the entry's position (a constant: never a value of the entry). */
const REDIRECT_URIS_REFUSAL = 'redirectUris is required when PUBLIC_URL is not set';

/** ADR-0052 §2: the panel's return address of the code flow on the installation's one public address (the panel's `oidcCallbackUrl`). */
export const oidcCallbackOf = (publicUrl: string): string => `${publicUrl}/auth/oidc/callback`;

/**
 * An entry as the API uses it: a bridge as written, an OIDC entry with its defaults and its secret (a missing, blank or placeholder secret fails naming its variable only).
 * An OIDC entry without `redirectUris` takes the panel's callback on `PUBLIC_URL` (ADR-0052 §2) and is refused, by its position, without it.
 */
function configOf(entry: RawEntry, env: NodeJS.ProcessEnv, position: number): AgentIdentityProviderConfig {
  if (!isOidcEntry(entry)) return entry;
  const publicUrl = entry.redirectUris === undefined ? parsePublicUrlEnv(env) : undefined;
  const redirectUris = entry.redirectUris ?? (publicUrl === undefined ? undefined : [oidcCallbackOf(publicUrl)]);
  if (redirectUris === undefined) throw new InvalidEnvironmentError([VARIABLE.providers], `entry ${position}: ${REDIRECT_URIS_REFUSAL}`);
  const clientSecret = read(env, entry.clientSecretVariable);
  if (clientSecret === undefined || isTemplatePlaceholder(clientSecret)) throw new InvalidEnvironmentError([entry.clientSecretVariable]);
  return {
    kind: entry.kind,
    name: entry.name,
    displayName: entry.displayName ?? entry.name,
    issuer: issuerOfEntry(entry),
    clientId: entry.clientId,
    clientSecret,
    clientAuthMethod: entry.clientAuthMethod ?? 'client_secret_basic',
    redirectUris,
    allowedDomains: 'allowedDomains' in entry ? (entry.allowedDomains ?? []) : [], // GOOGLE takes none (ADR-0047)
    jit: entry.jit ?? { enabled: false, allowedDomains: [] },
    ...(entry.accountManagementUrl === undefined ? {} : { accountManagementUrl: entry.accountManagementUrl }),
  };
}

function parseProviders(raw: string | undefined, env: NodeJS.ProcessEnv): readonly AgentIdentityProviderConfig[] {
  if (raw === undefined) return [];
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    throw new InvalidEnvironmentError([VARIABLE.providers]); // never the JSON: it holds the provider URLs
  }
  const parsed = providersSchema.safeParse(json);
  if (!parsed.success) {
    // F70: the one refusal that says why, by the entry's position; any other stays the variable's name alone (an entry holds URLs).
    const googleJit = Array.isArray(json) ? json.findIndex((entry) => personalGoogleEntrySchema.safeParse(entry).error?.issues.some((issue) => issue.message === GOOGLE_JIT_REFUSAL) === true) : -1;
    throw new InvalidEnvironmentError([VARIABLE.providers], googleJit < 0 ? undefined : `entry ${googleJit + 1}: ${GOOGLE_JIT_REFUSAL}`);
  }
  return parsed.data.map((entry, index) => configOf(entry, env, index + 1));
}

/**
 * Providers: JSON array (`AGENT_IDENTITY_PROVIDERS`), empty or unset = none of the installation's own (ADR-0046 §10). An entry without `kind` is a bridge; `kind` OIDC or
 * GOOGLE_WORKSPACE (F38) names the variable that holds its client secret (`clientSecretVariable`), which must be set. Key: `AGENT_TOKEN_SIGNING_KEY`
 * (an Ed25519 PKCS8 PEM that must import as such, newlines may be written as `\n`) and `AGENT_TOKEN_KEY_ID` go together, and are required when a provider
 * is configured. Errors name variables only: a value can be a key.
 */
export function parseAgentAuthEnv(env: NodeJS.ProcessEnv): AgentAuthConfig {
  const providers = parseProviders(read(env, VARIABLE.providers), env);
  const pem = read(env, VARIABLE.signingKey)?.replaceAll('\\n', '\n');
  const keyId = read(env, VARIABLE.keyId);
  const missing = named([pem === undefined, VARIABLE.signingKey], [keyId === undefined, VARIABLE.keyId]);
  if (missing.length === 2 && providers.length === 0) return { providers };
  if (missing.length > 0) throw new InvalidEnvironmentError(missing);
  if (pem === undefined || keyId === undefined) throw new InvalidEnvironmentError(missing); // narrows for the compiler
  const invalid = named([isTemplatePlaceholder(pem) || !PKCS8_PEM.test(pem) || ed25519PrivateKeyOf(pem) === undefined, VARIABLE.signingKey], [!keyIdSchema.safeParse(keyId).success, VARIABLE.keyId]);
  if (invalid.length > 0) throw new InvalidEnvironmentError(invalid);
  return { providers, tokenKey: { privateKeyPem: pem, keyId } };
}

/** Typed `agentAuth` namespace. The factory runs when the app is created, so a bad value fails the boot. */
export const agentAuthConfig = registerAs('agentAuth', (): AgentAuthConfig => parseAgentAuthEnv(process.env));
