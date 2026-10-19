import { problemCode } from './problem';

export type IssuedInvitation = { readonly ok: true; readonly link: string; readonly expiresAt: string } | { readonly ok: false; readonly code: string };

/** A sign-in provider as the panel lists it. `kind` names how its sign-in runs; an entry without one is a bridge, as in `NUXT_AGENT_PROVIDERS`. */
export interface SignInProvider {
  readonly name: string;
  readonly label: string;
  readonly kind?: string;
}

const CODE_FLOW_KINDS: ReadonlySet<string> = new Set(['OIDC', 'GOOGLE_WORKSPACE', 'GOOGLE']);

/** ADR-0069 §2: an invitation is bound to a provider of the code flow; a bridge has no code flow to carry it, so it is never offered. */
export const invitationProviders = <T extends SignInProvider>(providers: readonly T[]): T[] => providers.filter((provider) => provider.kind !== undefined && CODE_FLOW_KINDS.has(provider.kind));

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
