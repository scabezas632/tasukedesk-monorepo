import { describe, expect, it } from 'vitest';
import { invitationLink } from '../agent-invitation';

const VALUE = 'Zm9vYmFyYmF6cXV4cXV1eGNvcmdlZ3JhdWx0Z2FycGx5d2FsZG8';

describe('the link of an agent invitation (ADR-0069 §3, §6)', () => {
  it('opens the invitation page of the panel, names the provider in the query and carries the value in the fragment only', () => {
    const link = new URL(invitationLink('https://desk.example.com', 'google', VALUE));
    expect(link.origin).toBe('https://desk.example.com');
    expect(link.pathname).toBe('/invitation');
    expect(link.searchParams.get('provider')).toBe('google');
    expect(link.hash).toBe(`#${VALUE}`);
    expect(link.search).not.toContain(VALUE);
  });

  it('encodes the provider slug as a query value', () => {
    expect(invitationLink('http://localhost:3001', 'dev-oidc', VALUE)).toBe(`http://localhost:3001/invitation?provider=dev-oidc#${VALUE}`);
  });
});
