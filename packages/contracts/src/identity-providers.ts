import { z } from 'zod';

const id = z.uuid();
const instant = z.iso.datetime();
/** A provider's slug: the name agent identities are linked with (`POST /v1/agents/{id}/identities`). */
const slug = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);
/** The API narrows each URL further (https, public DNS names only: ADR-0046 §9) and answers 422 `INVALID_IDENTITY_PROVIDER_DATA` naming the field. */
const url = z.string().min(1).max(2048);
const displayName = z.string().trim().min(1).max(100);

/**
 * The kinds of ADR-0046 §1: `BRIDGE` (the signed handoff of the product users' bridge), `OIDC` (any OpenID Connect provider, through the discovery of its issuer) and
 * `GOOGLE_WORKSPACE` (Google's issuer, the `hd` of every sign-in among `allowedDomains`) and `GOOGLE` (personal Google accounts, Google's issuer with no `hd`, ADR-0047; an
 * `OIDC` provider cannot take Google's issuer). The OIDC kinds sign agents in through the authorization code flow the API runs.
 */
export const IDENTITY_PROVIDER_KINDS = ['BRIDGE', 'OIDC', 'GOOGLE_WORKSPACE', 'GOOGLE'] as const;
export const identityProviderKindSchema = z.enum(IDENTITY_PROVIDER_KINDS);
/**
 * The kind of a provider in an ANSWER: one of `IDENTITY_PROVIDER_KINDS` today, declared extensible (`x-extensible-enum`) because the list grows (ADR-0046 §1: SAML is out of
 * scope, not ruled out for ever), so a client must handle a kind it does not know. A request keeps the closed list.
 */
const identityProviderKindOutSchema = z.string().meta({ 'x-extensible-enum': [...IDENTITY_PROVIDER_KINDS] });

/** How the API authenticates to the provider's token endpoint (ADR-0046 §3). `private_key_jwt` uses a key Tasuke generates and publishes; Google takes a client secret only. */
export const clientAuthMethodSchema = z.enum(['client_secret_basic', 'client_secret_post', 'private_key_jwt']);

/** A DNS name (lowercased by the API). */
const domain = z.string().min(1).max(253);
const domains = z.array(domain).max(20);
/** ADR-0046 §13: off by default. On, a verified sign-in with one of the domains and no linked agent creates an agent with no roles and no teams. */
const jitSchema = z.strictObject({ enabled: z.boolean(), allowedDomains: domains }).meta({ id: 'IdentityProviderJit' });

/**
 * The fields of an OIDC or Google Workspace provider. The client secret is WRITE-ONLY: sealed at rest, never returned, never logged (ADR-0046 §4); without one an edit
 * keeps the provider's own. The API answers 409 `SECRET_SEALING_NOT_CONFIGURED` when the installation has no master key, and 422 `IDENTITY_PROVIDER_DISCOVERY_FAILED` when
 * the issuer's discovery document cannot be used.
 */
const oidcFields = {
  /** The audience of its ID tokens (ADR-0046 §2). */
  clientId: z.string().min(1).max(255).optional(),
  /** Default: the provider's current one, else `client_secret_basic`. */
  clientAuthMethod: clientAuthMethodSchema.optional(),
  clientSecret: z.string().min(1).max(1024).optional(),
  /** The callback pages registered at the provider: a sign-in must name one of them exactly. https on public DNS names; 1 to 10. */
  redirectUris: z.array(url).min(1).max(10).optional(),
  /** GOOGLE_WORKSPACE: the Workspace domains (`hd`) that may sign in; required there, not taken by OIDC or GOOGLE. A JIT domain is never a public e-mail domain (gmail.com, ...). */
  allowedDomains: domains.optional(),
  jit: jitSchema.optional(),
};

/**
 * `POST /v1/identity-providers` (ADR-0046 §11): a TENANT_ADMIN adds a provider to the organization. STRICT: the token rules are those of its kind (§5) and the management is
 * the organization's, so nothing else rides along. The issuer is compared exactly with the `iss` of each token.
 */
export const createIdentityProviderRequestSchema = z
  .strictObject({
    kind: identityProviderKindSchema,
    slug,
    displayName,
    /** Required for BRIDGE and OIDC (never Google's issuer); GOOGLE_WORKSPACE and GOOGLE have Google's (`https://accounts.google.com`). */
    issuer: url.optional(),
    /** BRIDGE only, required there. */
    jwksUri: url.optional(),
    /** BRIDGE only, required there: where the panel sends the browser to sign in. */
    ssoUrl: url.optional(),
    ...oidcFields,
  })
  .meta({ id: 'CreateIdentityProviderRequest' });
export type CreateIdentityProviderRequest = z.infer<typeof createIdentityProviderRequestSchema>;

/**
 * `PUT /v1/identity-providers/{id}`: the settings, all of them, those of the provider's kind only (another kind's field is 422 naming it). The slug and the kind never change,
 * nor the issuer: it must be the provider's own (409 otherwise). STRICT.
 */
export const updateIdentityProviderRequestSchema = z
  .strictObject({
    displayName,
    issuer: url.optional(),
    jwksUri: url.optional(),
    ssoUrl: url.optional(),
    ...oidcFields,
    /**
     * ADR-0102 §4.3, any kind: where agents manage their account at the provider (password, MFA), shown on their profile. https on a public name. Left out, the
     * provider keeps its own; `null` clears it (the Google kinds then show Google's).
     */
    accountManagementUrl: url.nullable().optional(),
  })
  .meta({ id: 'UpdateIdentityProviderRequest' });
export type UpdateIdentityProviderRequest = z.infer<typeof updateIdentityProviderRequestSchema>;

/** A provider of the organization: its configuration, never a secret. `managedBy: ENVIRONMENT` is the installation's (single mode), read-only through the API. */
export const identityProviderSchema = z
  .object({
    id,
    slug: z.string(),
    kind: identityProviderKindOutSchema,
    displayName: z.string(),
    managedBy: z.enum(['ENVIRONMENT', 'TENANT']),
    enabled: z.boolean(),
    issuer: z.string(),
    jwksUri: z.string(),
    /** `null` for a provider of the environment and for the OIDC kinds. */
    ssoUrl: z.string().nullable(),
    /**
     * ADR-0102 §4.3: where agents manage their account at the provider; `https://myaccount.google.com` for the Google kinds unless one was set; `null`: none.
     * Always answered; optional in the schema only so that clients written before it keep compiling.
     */
    accountManagementUrl: z.string().nullable().optional(),
    createdAt: instant,
    /** The OIDC kinds only. Never the client secret. */
    clientId: z.string().optional(),
    clientAuthMethod: clientAuthMethodSchema.optional(),
    redirectUris: z.array(z.string()).optional(),
    allowedDomains: z.array(z.string()).optional(),
    jit: z.object({ enabled: z.boolean(), allowedDomains: z.array(z.string()) }).optional(),
    /** From the issuer's discovery document. */
    authorizationEndpoint: z.string().optional(),
    tokenEndpoint: z.string().optional(),
    /**
     * `private_key_jwt`: the keys Tasuke publishes for the provider at `GET /v1/auth/oidc/{tenant}/{provider}/jwks`, the signing one first. Their ids and ages only: never a
     * private key.
     */
    clientKeys: z
      .array(
        z.object({
          kid: z.string(),
          createdAt: instant,
          /** F39: when the key's self-signed certificate stops being valid (download it at `GET /v1/identity-providers/{id}/client-keys/{kid}/certificate`). Absent for a key made before certificates. */
          certificateExpiresAt: instant.optional(),
          /** F64: when the key starts signing client assertions: a rotated key after its publish grace, so providers that cached the key set have it. */
          signsFrom: instant,
          /** F64: whether this is the key signing client assertions now (exactly one of the list). */
          signing: z.boolean(),
        }),
      )
      .optional(),
    /**
     * F65, `private_key_jwt`: the public URL of the key set above, what the administrator registers at the provider. Present only when the API knows its own public
     * URL (`API_PUBLIC_URL`).
     */
    keySetUrl: z.string().optional(),
  })
  .meta({ id: 'IdentityProvider' });
export type IdentityProvider = z.infer<typeof identityProviderSchema>;

/** The providers of the organization that are not deleted, oldest first: a small list, one page. */
export const identityProviderListSchema = z.object({ items: z.array(identityProviderSchema) }).meta({ id: 'IdentityProviderList' });
export type IdentityProviderList = z.infer<typeof identityProviderListSchema>;

export const identityProviderCreatedSchema = z.object({ id }).meta({ id: 'IdentityProviderCreated' });
export type IdentityProviderCreated = z.infer<typeof identityProviderCreatedSchema>;

/** `POST /v1/identity-providers/{id}/client-keys`: the id of the new signing key. */
export const clientKeyCreatedSchema = z.object({ kid: z.string() }).meta({ id: 'ClientKeyCreated' });
export type ClientKeyCreated = z.infer<typeof clientKeyCreatedSchema>;

/**
 * `GET /v1/auth/oidc/{tenant}/{provider}/jwks` (RFC 7517): the public keys of Tasuke's client assertions for one provider (`private_key_jwt`, RFC 7523), for the provider to
 * fetch. Public, unauthenticated and cacheable; public RSA keys only.
 */
export const clientJwksSchema = z
  .object({
    keys: z.array(
      z.object({
        kty: z.string(),
        n: z.string(),
        e: z.string(),
        kid: z.string(),
        alg: z.string(),
        use: z.string(),
        /** F39: the key's self-signed certificate, DER in base64 (RFC 7517 §4.7), for a provider that pins a certificate (Entra ID). */
        x5c: z.array(z.string()).optional(),
        /** F39: the SHA-256 thumbprint of that certificate, base64url (RFC 7517 §4.9). */
        'x5t#S256': z.string().optional(),
      }),
    ),
  })
  .meta({ id: 'ClientJwks' });
export type ClientJwks = z.infer<typeof clientJwksSchema>;

/** `GET /v1/auth/sign-in-options?tenant=<slug>` (F63): the organization by its slug; absent, the one of the configured mode (single: the default one). */
export const signInOptionsQuerySchema = z.strictObject({ tenant: z.string().min(1).max(63).optional() }); // no component of its own: the document expands it into parameters
export type SignInOptionsQuery = z.infer<typeof signInOptionsQuerySchema>;

/**
 * `GET /v1/auth/sign-in-options` (F63): the ways to sign in to an organization, for its login page, before anybody is signed in. Public and briefly cacheable. The enabled
 * providers only, oldest first, by slug (what `POST /v1/auth/oidc/authorizations` takes), display name and kind: never their configuration. An organization nobody knows
 * answers the same empty list as one without providers.
 */
export const signInOptionsSchema = z
  .object({
    items: z.array(
      z.object({
        slug: z.string(),
        displayName: z.string(),
        kind: identityProviderKindOutSchema,
        /** F68, BRIDGE only: where its users are sent to sign in (public by nature). Absent for the OIDC kinds and for a bridge of the environment whose entry names none (F77). */
        ssoUrl: z.string().optional(),
      }),
    ),
  })
  .meta({ id: 'SignInOptions' });
export type SignInOptions = z.infer<typeof signInOptionsSchema>;
