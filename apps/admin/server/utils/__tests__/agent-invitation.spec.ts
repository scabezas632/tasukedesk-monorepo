import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { invitationLink, invitationStartFailureLog } from '../agent-invitation';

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

describe('the log line of a refused start with an invitation (ADR-0069 §6)', () => {
  it('names the status the API answered', () => {
    expect(invitationStartFailureLog(new TasukeApiError({ status: 401, code: 'AUTHENTICATION_FAILED' }))).toBe('invitation_start_failed status=401');
  });

  it('tells an API that could not be reached apart from an unexpected local error', () => {
    expect(invitationStartFailureLog(new TasukeNetworkError(new Error('ECONNREFUSED')))).toBe('invitation_start_failed cause=api_unreachable');
    expect(invitationStartFailureLog(new TypeError('boom'))).toBe('invitation_start_failed cause=unexpected');
  });

  it('never carries the message of the error, where a value could hide', () => {
    expect(invitationStartFailureLog(new Error(VALUE))).not.toContain(VALUE);
    expect(invitationStartFailureLog(new TasukeNetworkError(new Error(VALUE), VALUE))).not.toContain(VALUE);
  });
});
