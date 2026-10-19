import type { IdentityProvider } from '@tasuke/sdk';
import { problemCode } from './problem';

export type IssuedInvitation = { readonly ok: true; readonly link: string; readonly expiresAt: string } | { readonly ok: false; readonly code: string };

/** A provider the invite dialog offers: its slug and the name the organization gave it. */
export interface InvitationProvider {
  readonly name: string;
  readonly label: string;
}

const CODE_FLOW_KINDS: ReadonlySet<string> = new Set(['OIDC', 'GOOGLE_WORKSPACE', 'GOOGLE']);

/**
 * ADR-0069 §2: an invitation is bound to a usable provider of the code flow of the organization, the ones the API accepts: read from the organization's own list
 * (`/api/identity-providers`, its administrator's), enabled and of a code-flow kind. A bridge has no code flow to carry it, so it is never offered.
 */
export const invitationProvidersOf = (items: readonly Pick<IdentityProvider, 'slug' | 'displayName' | 'kind' | 'enabled'>[]): InvitationProvider[] =>
  items.filter((item) => item.enabled && CODE_FLOW_KINDS.has(item.kind)).map((item) => ({ name: item.slug, label: item.displayName }));

/**
 * Issues an invitation through the BFF (ADR-0069 §10). The answer holds the link with the value in its fragment, which exists in readable form only now: it goes straight to whoever
 * asked, to be shown once, and is kept nowhere here (no store, no cache, no log). An answer without a link is not a success the panel can show.
 */
export async function issueAgentInvitation(api: (url: string, options: { method: string; body: unknown }) => Promise<unknown>, agentId: string, provider: string): Promise<IssuedInvitation> {
  try {
    const issued = (await api(`/api/agents/${encodeURIComponent(agentId)}/invitations`, { method: 'POST', body: { provider } })) as { link?: unknown; expiresAt?: unknown } | undefined;
    if (typeof issued?.link !== 'string' || typeof issued.expiresAt !== 'string') return { ok: false, code: 'UNKNOWN' };
    return { ok: true, link: issued.link, expiresAt: issued.expiresAt };
  } catch (error) {
    return { ok: false, code: problemCode(error) };
  }
}
