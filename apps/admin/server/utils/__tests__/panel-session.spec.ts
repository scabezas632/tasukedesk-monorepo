import { describe, expect, it } from 'vitest';
import { failureDestination } from '../panel-session';

const query = (location: string): Record<string, string> => Object.fromEntries(new URL(location, 'http://panel.test').searchParams);

describe('failureDestination (T4)', () => {
  const codeFlow = { provider: 'dev-oidc' };

  it('names the code-flow provider of a refused sign-in, for the account chooser, next to its reference', () => {
    expect(query(failureDestination('AUTHENTICATION_FAILED', undefined, undefined, codeFlow, 'K7Q29FD4'))).toEqual({ error: 'AUTHENTICATION_FAILED', reference: 'K7Q29FD4', provider: 'dev-oidc' });
  });

  it('decides by the code alone: another failure is never given the provider, even with a reference', () => {
    expect(query(failureDestination('RATE_LIMITED', 7, undefined, codeFlow, 'K7Q29FD4'))).toEqual({ error: 'RATE_LIMITED', retry: '7', reference: 'K7Q29FD4' });
    expect(query(failureDestination('SIGN_IN_RESTART_REQUIRED', undefined, undefined, codeFlow, undefined))).toEqual({ error: 'SIGN_IN_RESTART_REQUIRED' });
  });

  it('names no provider for a bridge, which sealed none', () => {
    expect(query(failureDestination('AUTHENTICATION_FAILED', undefined, '/inbox', {}, 'K7Q29FD4'))).toEqual({ error: 'AUTHENTICATION_FAILED', reference: 'K7Q29FD4', returnTo: '/inbox' });
  });

  it('sends an invitation whose account is another agent\'s back to the invitation page, and any other sign-in to the login page', () => {
    expect(failureDestination('IDENTITY_LINKED_TO_ANOTHER_AGENT', undefined, undefined, { provider: 'dev-oidc', invitation: true }, undefined)).toBe('/invitation?provider=dev-oidc&error=IDENTITY_LINKED_TO_ANOTHER_AGENT');
    expect(failureDestination('IDENTITY_LINKED_TO_ANOTHER_AGENT', undefined, undefined, codeFlow, undefined)).toBe('/login?error=IDENTITY_LINKED_TO_ANOTHER_AGENT');
    expect(failureDestination('IDENTITY_LINKED_TO_ANOTHER_AGENT', undefined, undefined, { invitation: true }, undefined)).toBe('/login?error=IDENTITY_LINKED_TO_ANOTHER_AGENT');
  });
});
