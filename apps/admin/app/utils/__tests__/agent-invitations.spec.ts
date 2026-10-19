import { describe, expect, it, vi } from 'vitest';
import type { IdentityProvider } from '@tasuke/sdk';
import { invitationProvidersOf, issueAgentInvitation } from '../agent-invitations';

const LINK = 'https://desk.example.com/invitation?provider=google#Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5d2FsZG8';

describe('issuing an agent invitation through the BFF (ADR-0069)', () => {
  it('posts the provider for the agent and hands back the link and its expiry', async () => {
    const api = vi.fn(() => Promise.resolve({ link: LINK, expiresAt: '2026-10-22T12:00:00.000Z' }));
    expect(await issueAgentInvitation(api, 'a/1', 'google')).toEqual({ ok: true, link: LINK, expiresAt: '2026-10-22T12:00:00.000Z' });
    expect(api).toHaveBeenCalledWith('/api/agents/a%2F1/invitations', { method: 'POST', body: { provider: 'google' } });
  });

  it('reports a refusal by its code', async () => {
    const api = vi.fn(() => Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: 'AGENT_INACTIVE' } } })));
    expect(await issueAgentInvitation(api, 'a1', 'google')).toEqual({ ok: false, code: 'AGENT_INACTIVE' });
  });

  it('never calls an answer without a link a success', async () => {
    const api = vi.fn(() => Promise.resolve({ expiresAt: '2026-10-22T12:00:00.000Z' }));
    expect(await issueAgentInvitation(api, 'a1', 'google')).toEqual({ ok: false, code: 'UNKNOWN' });
  });
});

describe('the providers an invitation can be bound to', () => {
  const provider = (slug: string, kind: string, enabled = true) => ({ slug, displayName: slug.toUpperCase(), kind, enabled }) as IdentityProvider;

  it('are the enabled providers of the organization of the code flow, by slug and display name, never a bridge or a disabled one', () => {
    const items = [provider('backoffice', 'BRIDGE'), provider('google', 'GOOGLE'), provider('workspace', 'GOOGLE_WORKSPACE'), provider('entra', 'OIDC'), provider('old', 'OIDC', false)];
    expect(invitationProvidersOf(items)).toEqual([
      { name: 'google', label: 'GOOGLE' },
      { name: 'workspace', label: 'WORKSPACE' },
      { name: 'entra', label: 'ENTRA' },
    ]);
  });
});
