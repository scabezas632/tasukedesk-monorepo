/**
 * The bounds the API puts on an agent invitation and on the slug of an identity provider, shared by the invitation page and the BFF so both refuse the same input. They copy the
 * API contract (`packages/contracts`, which the panel may not import): the invitation value is base64url of at least 256 bits (ADR-0069 §3), 43 to 128 characters; a provider slug
 * is the `slug` of an identity provider (ADR-0046), a lowercase letter then 1 to 31 lowercase letters, digits or hyphens.
 */
export const INVITATION_VALUE = /^[A-Za-z0-9_-]{43,128}$/;
export const PROVIDER_SLUG = /^[a-z][a-z0-9-]{1,31}$/;

/** The provider kinds whose sign-in is the authorization code flow the API runs (ADR-0046 §3, ADR-0047), the only ones an invitation can be bound to (ADR-0069 §2). */
export const CODE_FLOW_PROVIDER_KINDS = ['OIDC', 'GOOGLE_WORKSPACE', 'GOOGLE'] as const;
export type CodeFlowKind = (typeof CODE_FLOW_PROVIDER_KINDS)[number];

export const isCodeFlowKind = (kind: string): kind is CodeFlowKind => (CODE_FLOW_PROVIDER_KINDS as readonly string[]).includes(kind);
