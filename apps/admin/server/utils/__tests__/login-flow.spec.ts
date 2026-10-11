import { describe, expect, it } from 'vitest';
import { authorizationState, newLoginState, oidcCallbackUrl, ssoRedirectUrl, statesMatch } from '../login-flow';

describe('newLoginState', () => {
  it('is URL-safe, at least 128 bits and different every time', () => {
    const states = new Set(Array.from({ length: 20 }, () => newLoginState()));
    expect(states.size).toBe(20);
    for (const state of states) expect(state).toMatch(/^[A-Za-z0-9_-]{22,256}$/);
  });
});

describe('ssoRedirectUrl', () => {
  it('sends state and the panel callback to the provider, keeping what the provider URL already has', () => {
    const url = new URL(ssoRedirectUrl('http://127.0.0.1:4010/tasuke/sso?tenant=a', 's-1', 'http://localhost:3001/api/auth/callback'));
    expect(url.origin + url.pathname).toBe('http://127.0.0.1:4010/tasuke/sso');
    expect(url.searchParams.get('tenant')).toBe('a');
    expect(url.searchParams.get('state')).toBe('s-1');
    expect(url.searchParams.get('redirect_uri')).toBe('http://localhost:3001/api/auth/callback');
  });
});

describe('statesMatch', () => {
  it('is true for equal strings only', () => {
    expect(statesMatch('abc', 'abc')).toBe(true);
    expect(statesMatch('abc', 'abd')).toBe(false);
    expect(statesMatch('abc', 'abcd')).toBe(false);
    expect(statesMatch('abc', '')).toBe(false);
    expect(statesMatch('', '')).toBe(false); // an empty state proves nothing
    expect(statesMatch('abc', undefined)).toBe(false);
  });
});

describe('authorizationState', () => {
  it('reads the state the API put in the authorization URL it built', () => {
    expect(authorizationState('https://idp.example.com/authorize?response_type=code&state=s-42&nonce=n')).toBe('s-42');
  });

  it.each([['no state', 'https://idp.example.com/authorize?code_challenge=x'], ['an empty state', 'https://idp.example.com/authorize?state='], ['no URL at all', 'not a url']])('is undefined for %s', (_label, url) => {
    expect(authorizationState(url)).toBeUndefined();
  });
});

describe('oidcCallbackUrl', () => {
  it('is the page of the panel the provider sends the browser back to (docs/09)', () => {
    expect(oidcCallbackUrl('https://desk.example.com')).toBe('https://desk.example.com/auth/oidc/callback');
  });
});
