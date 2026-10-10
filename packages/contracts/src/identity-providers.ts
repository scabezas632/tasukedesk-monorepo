import { z } from 'zod';

const id = z.uuid();
const instant = z.iso.datetime();
/** A provider's slug: the name agent identities are linked with (`POST /v1/agents/{id}/identities`). */
const slug = z.string().regex(/^[a-z][a-z0-9-]{1,31}$/);
/** The API narrows each URL further (https, public DNS names only: ADR-0046 §9) and answers 422 `INVALID_IDENTITY_PROVIDER_DATA` naming the field. */
const url = z.string().min(1).max(2048);
const displayName = z.string().trim().min(1).max(100);

/** The kinds of ADR-0046 §1 the API takes. Only BRIDGE (the signed handoff of the product users' bridge) exists yet; OIDC kinds come later as new variants. */
export const identityProviderKindSchema = z.enum(['BRIDGE']);

/**
 * `POST /v1/identity-providers` (ADR-0046 §11): a TENANT_ADMIN adds a provider to the organization. STRICT: the token rules are those of its kind (§5) and the management is
 * the organization's, so nothing else rides along. The issuer is compared exactly with the `iss` of each token.
 */
export const createIdentityProviderRequestSchema = z
  .strictObject({
    kind: identityProviderKindSchema,
    slug,
    displayName,
    issuer: url,
    jwksUri: url,
    /** Where the panel sends the browser to sign in. */
    ssoUrl: url,
  })
  .meta({ id: 'CreateIdentityProviderRequest' });
export type CreateIdentityProviderRequest = z.infer<typeof createIdentityProviderRequestSchema>;

/** `PUT /v1/identity-providers/{id}`: the settings, all of them. The slug and the kind never change, nor the issuer: it must be the provider's own (409 otherwise). STRICT. */
export const updateIdentityProviderRequestSchema = z
  .strictObject({ displayName, issuer: url, jwksUri: url, ssoUrl: url })
  .meta({ id: 'UpdateIdentityProviderRequest' });
export type UpdateIdentityProviderRequest = z.infer<typeof updateIdentityProviderRequestSchema>;

/** A provider of the organization: its configuration, never a secret. `managedBy: ENVIRONMENT` is the installation's (single mode), read-only through the API. */
export const identityProviderSchema = z
  .object({
    id,
    slug: z.string(),
    kind: identityProviderKindSchema,
    displayName: z.string(),
    managedBy: z.enum(['ENVIRONMENT', 'TENANT']),
    enabled: z.boolean(),
    issuer: z.string(),
    jwksUri: z.string(),
    /** `null` for a provider of the environment. */
    ssoUrl: z.string().nullable(),
    createdAt: instant,
  })
  .meta({ id: 'IdentityProvider' });
export type IdentityProvider = z.infer<typeof identityProviderSchema>;

/** The providers of the organization that are not deleted, oldest first: a small list, one page. */
export const identityProviderListSchema = z.object({ items: z.array(identityProviderSchema) }).meta({ id: 'IdentityProviderList' });
export type IdentityProviderList = z.infer<typeof identityProviderListSchema>;

export const identityProviderCreatedSchema = z.object({ id }).meta({ id: 'IdentityProviderCreated' });
export type IdentityProviderCreated = z.infer<typeof identityProviderCreatedSchema>;
