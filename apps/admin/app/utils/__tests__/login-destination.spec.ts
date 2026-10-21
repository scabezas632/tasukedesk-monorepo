import { describe, expect, it } from 'vitest';
import { loginLocation, providerLoginHref } from '../login-destination';

describe('loginLocation', () => {
  it('names the page a signed-out agent was going to, with its query and fragment', () => {
    const location = loginLocation('/inbox/t-1?product=p-1#escalations');
    const url = new URL(location, 'http://panel.test');
    expect(url.pathname).toBe('/login');
    expect(url.searchParams.get('returnTo')).toBe('/inbox/t-1?product=p-1#escalations');
    expect(url.hash).toBe(''); // the fragment travels encoded inside the query, so the server sees it
  });

  it('is the plain login page for the root, as before', () => {
    expect(loginLocation('/')).toBe('/login');
    expect(loginLocation('')).toBe('/login');
  });
});

describe('providerLoginHref', () => {
  it('starts the sign-in of a provider, carrying the destination for the BFF to check and seal', () => {
    const url = new URL(providerLoginHref('dev idp', '/inbox?product=p-1#escalations'), 'http://panel.test');
    expect(url.pathname).toBe('/api/auth/login/dev%20idp');
    expect(url.searchParams.get('returnTo')).toBe('/inbox?product=p-1#escalations');
  });

  it('adds the fragment the browser kept on the login page when the BFF named the page without it (a server redirect never sees a fragment)', () => {
    const url = new URL(providerLoginHref('dev-idp', '/inbox?product=p-1', '#escalations'), 'http://panel.test');
    expect(url.searchParams.get('returnTo')).toBe('/inbox?product=p-1#escalations');
  });

  it('keeps the fragment the destination already has', () => {
    const url = new URL(providerLoginHref('dev-idp', '/inbox#escalations', '#other'), 'http://panel.test');
    expect(url.searchParams.get('returnTo')).toBe('/inbox#escalations');
  });

  it('carries no fragment without a destination', () => {
    expect(providerLoginHref('dev-idp', undefined, '#escalations')).toBe('/api/auth/login/dev-idp');
  });

  it.each([undefined, '', ['/inbox'], null])('starts it without a destination when there is none (%s)', (returnTo) => {
    expect(providerLoginHref('dev-idp', returnTo)).toBe('/api/auth/login/dev-idp');
  });
});
