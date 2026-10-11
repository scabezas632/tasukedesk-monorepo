import type { IdentityProvider } from '@tasuke/sdk';

/**
 * The form and the list of the organization's identity providers (ADR-0046, ADR-0047). Which fields a kind takes is said here only to show the right form; every rule (the URL rules,
 * discovery, a public domain in JIT, the lockout guard) is the API's, which answers with a code the screen puts in words.
 */
export const PROVIDER_KINDS = ['OIDC', 'GOOGLE_WORKSPACE', 'GOOGLE', 'BRIDGE'] as const;
export type ProviderKind = (typeof PROVIDER_KINDS)[number];
export type ClientAuthMethod = 'client_secret_basic' | 'client_secret_post' | 'private_key_jwt';

export type ProviderField = 'issuer' | 'jwksUri' | 'ssoUrl' | 'clientId' | 'clientAuthMethod' | 'clientSecret' | 'redirectUris' | 'allowedDomains' | 'jit';

const FIELDS: Readonly<Record<ProviderKind, readonly ProviderField[]>> = {
  BRIDGE: ['issuer', 'jwksUri', 'ssoUrl'],
  OIDC: ['issuer', 'clientId', 'clientAuthMethod', 'clientSecret', 'redirectUris', 'allowedDomains', 'jit'],
  GOOGLE_WORKSPACE: ['clientId', 'clientAuthMethod', 'clientSecret', 'redirectUris', 'allowedDomains', 'jit'],
  // Personal accounts (ADR-0047): no `hd`, so no domains, and no JIT (a consumer account can hold any address).
  GOOGLE: ['clientId', 'clientAuthMethod', 'clientSecret', 'redirectUris'],
};

/** The fields of the form for a kind, in the order the form shows them. */
export const fieldsOf = (kind: ProviderKind): readonly ProviderField[] => FIELDS[kind];

/** How the API may authenticate as the client: Google takes a secret only; private_key_jwt is for the providers that accept it (Entra ID, Okta...). */
export const authMethodsOf = (kind: ProviderKind): readonly ClientAuthMethod[] =>
  kind === 'OIDC' ? ['client_secret_basic', 'client_secret_post', 'private_key_jwt'] : ['client_secret_basic', 'client_secret_post'];

/** A kind the panel knows, from what the API returned (its `kind` is an extensible enumeration). */
export const knownKind = (kind: string): ProviderKind | undefined => (PROVIDER_KINDS as readonly string[]).includes(kind) ? (kind as ProviderKind) : undefined;

/** What the form holds while it is edited: text as typed, one address or domain per line. The secret is never filled from the API, which never returns it. */
export interface ProviderDraft {
  readonly kind: ProviderKind;
  readonly slug: string;
  readonly displayName: string;
  readonly issuer: string;
  readonly jwksUri: string;
  readonly ssoUrl: string;
  readonly clientId: string;
  readonly clientAuthMethod: ClientAuthMethod;
  readonly clientSecret: string;
  readonly redirectUris: string;
  readonly allowedDomains: string;
  readonly jitEnabled: boolean;
  readonly jitDomains: string;
  /** How the stored provider authenticates (an edit), to tell whether there is a stored secret to keep. */
  readonly storedClientAuthMethod?: ClientAuthMethod;
}

export function draftOf(provider: IdentityProvider | undefined, kind: ProviderKind = 'OIDC'): ProviderDraft {
  return {
    kind: (provider === undefined ? undefined : knownKind(provider.kind)) ?? kind,
    slug: provider?.slug ?? '',
    displayName: provider?.displayName ?? '',
    issuer: provider?.issuer ?? '',
    jwksUri: provider?.kind === 'BRIDGE' ? provider.jwksUri : '',
    ssoUrl: provider?.ssoUrl ?? '',
    clientId: provider?.clientId ?? '',
    clientAuthMethod: provider?.clientAuthMethod ?? 'client_secret_basic',
    clientSecret: '',
    redirectUris: (provider?.redirectUris ?? []).join('\n'),
    allowedDomains: (provider?.allowedDomains ?? []).join('\n'),
    jitEnabled: provider?.jit?.enabled ?? false,
    jitDomains: (provider?.jit?.allowedDomains ?? []).join('\n'),
    ...(provider?.clientAuthMethod === undefined ? {} : { storedClientAuthMethod: provider.clientAuthMethod }),
  };
}

export type DraftField = Exclude<keyof ProviderDraft, 'kind' | 'jitEnabled'>;

export interface ProviderRequest {
  readonly kind?: ProviderKind;
  readonly slug?: string;
  readonly displayName: string;
  readonly issuer?: string;
  readonly jwksUri?: string;
  readonly ssoUrl?: string;
  readonly clientId?: string;
  readonly clientAuthMethod?: ClientAuthMethod;
  readonly clientSecret?: string;
  readonly redirectUris?: readonly string[];
  readonly allowedDomains?: readonly string[];
  readonly jit?: { readonly enabled: boolean; readonly allowedDomains: readonly string[] };
}

const lines = (text: string): string[] => text.split('\n').map((line) => line.trim()).filter((line) => line !== '');
const SLUG = /^[a-z][a-z0-9-]{1,31}$/;

/**
 * The body of `POST` (create) or `PUT` (edit) for a draft, with only the fields of its kind, or the first field the API would refuse for its shape (empty, too long, too many lines).
 * The issuer is typed at creation only; an edit sends it back as it is (it never changes, ADR-0046 §11, and the API requires it on a bridge and refuses another one). An edit sends the
 * secret only when one was typed: empty keeps the stored one.
 */
export function providerRequest(draft: ProviderDraft, mode: 'create' | 'edit'): { readonly ok: true; readonly value: ProviderRequest } | { readonly ok: false; readonly field: DraftField } {
  const fields = fieldsOf(draft.kind);
  const fail = (field: DraftField) => ({ ok: false, field }) as const;
  const displayName = draft.displayName.trim();
  if (displayName === '' || displayName.length > 100) return fail('displayName');
  const slug = draft.slug.trim();
  if (mode === 'create' && !SLUG.test(slug)) return fail('slug');
  const value: { -readonly [K in keyof ProviderRequest]: ProviderRequest[K] } = mode === 'create' ? { kind: draft.kind, slug, displayName } : { displayName };

  if (fields.includes('issuer')) {
    if (draft.issuer.trim() === '') return fail('issuer');
    value.issuer = draft.issuer.trim();
  }
  if (fields.includes('jwksUri')) {
    if (draft.jwksUri.trim() === '') return fail('jwksUri');
    value.jwksUri = draft.jwksUri.trim();
  }
  if (fields.includes('ssoUrl')) {
    if (draft.ssoUrl.trim() === '') return fail('ssoUrl');
    value.ssoUrl = draft.ssoUrl.trim();
  }
  if (fields.includes('clientId')) {
    const clientId = draft.clientId.trim();
    if (clientId === '' || clientId.length > 255) return fail('clientId');
    value.clientId = clientId;
    value.clientAuthMethod = authMethodsOf(draft.kind).includes(draft.clientAuthMethod) ? draft.clientAuthMethod : 'client_secret_basic';
    if (value.clientAuthMethod !== 'private_key_jwt') {
      // An empty secret keeps the stored one, so it is accepted only on an edit of a provider that has one: never at creation, and never when moving from private_key_jwt.
      const keepsStored = mode === 'edit' && draft.storedClientAuthMethod !== undefined && draft.storedClientAuthMethod !== 'private_key_jwt';
      if (draft.clientSecret.length > 1024 || (draft.clientSecret === '' && !keepsStored)) return fail('clientSecret');
      if (draft.clientSecret !== '') value.clientSecret = draft.clientSecret;
    }
  }
  if (fields.includes('redirectUris')) {
    const uris = lines(draft.redirectUris);
    if (uris.length === 0 || uris.length > 10) return fail('redirectUris');
    value.redirectUris = uris;
  }
  if (fields.includes('allowedDomains')) {
    const domains = lines(draft.allowedDomains);
    if (domains.length > 20 || (draft.kind === 'GOOGLE_WORKSPACE' && domains.length === 0)) return fail('allowedDomains');
    value.allowedDomains = domains;
  }
  if (fields.includes('jit')) {
    const domains = lines(draft.jitDomains);
    if (domains.length > 20) return fail('jitDomains');
    value.jit = { enabled: draft.jitEnabled, allowedDomains: domains };
  }
  return { ok: true, value };
}

export type CertificateState = 'none' | 'ok' | 'expiring' | 'expired';
const WARNING_DAYS = 30;

/** Whether a certificate of a client key needs attention: it expires within 30 days, or it already did. A key without one (made before certificates existed) has `none`. */
export function certificateState(expiresAt: string | undefined, now: number): CertificateState {
  if (expiresAt === undefined) return 'none';
  const left = Date.parse(expiresAt) - now;
  if (left <= 0) return 'expired';
  return left <= WARNING_DAYS * 86_400_000 ? 'expiring' : 'ok';
}

export interface ProviderRow {
  readonly id: string;
  readonly provider: IdentityProvider;
  readonly kind: ProviderKind | undefined;
  readonly managedByEnvironment: boolean;
  /** `none` for the kinds without JIT (BRIDGE, GOOGLE). */
  readonly jit: 'on' | 'off' | 'none';
  /** The certificate of the client key that signs now (`signing`): the one whose expiry stops the sign-in. `none` when no key signs. */
  readonly certificate: CertificateState;
}

export function providerRows(providers: readonly IdentityProvider[], now: number): ProviderRow[] {
  return providers.map((provider) => {
    const kind = knownKind(provider.kind);
    const signing = (provider.clientKeys ?? []).find((key) => key.signing);
    return {
      id: provider.id,
      provider,
      kind,
      managedByEnvironment: provider.managedBy === 'ENVIRONMENT',
      jit: kind !== undefined && fieldsOf(kind).includes('jit') ? (provider.jit?.enabled === true ? 'on' : 'off') : 'none',
      certificate: provider.clientAuthMethod === 'private_key_jwt' ? (signing === undefined ? 'none' : certificateState(signing.certificateExpiresAt, now)) : 'none',
    };
  });
}
