import { afterEach, describe, expect, it, vi } from 'vitest';
import { loginLocation, providerLoginHref, signedInDestination } from '../login-destination';

describe('loginLocation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('keeps the destination of the login page in any letter case or with a trailing slash', () => {
    const named = new URL(loginLocation('/inbox/t-1?product=p-1#escalations'), 'http://panel.test').searchParams.get('returnTo');
    expect(loginLocation(`/LOGIN?returnTo=${encodeURIComponent(named ?? '')}`)).toBe(loginLocation('/inbox/t-1?product=p-1#escalations'));
    expect(loginLocation(`/login/?returnTo=${encodeURIComponent(named ?? '')}`)).toBe(loginLocation('/inbox/t-1?product=p-1#escalations'));
  });

  it('still names the page in a browser without URL.canParse (Safari before 17)', () => {
    vi.stubGlobal('URL', Object.assign(class extends URL {}, { canParse: undefined }));
    expect(new URL(loginLocation('/inbox/t-1?product=p-1'), 'http://panel.test').searchParams.get('returnTo')).toBe('/inbox/t-1?product=p-1');
  });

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

  it('carries the reason the session ended alongside the page to come back to (T19)', () => {
    const url = new URL(loginLocation('/inbox/t-1?product=p-1#escalations', 'TENANT_SUSPENDED'), 'http://panel.test');
    expect(url.searchParams.get('error')).toBe('TENANT_SUSPENDED');
    expect(url.searchParams.get('returnTo')).toBe('/inbox/t-1?product=p-1#escalations');
    expect(loginLocation('/', 'TENANT_SUSPENDED')).toBe('/login?error=TENANT_SUSPENDED');
  });

  it('names, from the login page itself, the destination that page was given: the address stays the same and only a reason is added (T19)', () => {
    const onLogin = loginLocation('/inbox/t-1?product=p-1#escalations');
    expect(loginLocation(onLogin)).toBe(onLogin);
    const withReason = new URL(loginLocation(onLogin, 'TENANT_SUSPENDED'), 'http://panel.test');
    expect(withReason.searchParams.get('error')).toBe('TENANT_SUSPENDED');
    expect(withReason.searchParams.get('returnTo')).toBe('/inbox/t-1?product=p-1#escalations');
    expect(loginLocation('/login?returnTo=%2F%2Fevil.com')).toBe('/login');
  });

  it.each(['/login', '/login?error=TENANT_SUSPENDED', '/LOGIN/', '//evil.com', '/\\evil.com', 'https://evil.com', '/api/me', '/%2F%2Fevil.com'])(
    'carries no destination the sign-in would refuse (%s): the login page itself, the BFF or another site (T19)',
    (fullPath) => {
      expect(loginLocation(fullPath)).toBe('/login');
      expect(loginLocation(fullPath, 'TENANT_SUSPENDED')).toBe('/login?error=TENANT_SUSPENDED');
    },
  );
});

describe('signedInDestination (T19: an agent already signed in opens the login page)', () => {
  it('goes to the destination the login page was given, with its query and fragment', () => {
    expect(signedInDestination('/inbox/t-1?product=p-1#escalations')).toBe('/inbox/t-1?product=p-1#escalations');
  });

  it('adds the fragment the browser kept on the login page when the destination has none', () => {
    expect(signedInDestination('/inbox?product=p-1', '#escalations')).toBe('/inbox?product=p-1#escalations');
    expect(signedInDestination('/inbox#escalations', '#other')).toBe('/inbox#escalations');
  });

  it.each([undefined, '', null, ['/inbox'], 42])('goes to the root without a destination (%s)', (returnTo) => {
    expect(signedInDestination(returnTo, '#escalations')).toBe('/');
  });

  it.each([
    '//evil.com',
    '/\\evil.com',
    '/\\/evil.com',
    'https://evil.com',
    '%2F%2Fevil.com',
    '/%2F%2Fevil.com',
    '/%252F%252Fevil.com',
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    '/api/x',
    '/API/x',
    '/%61pi/x',
    '/auth/oidc/callback',
    '/login',
    '/login?returnTo=/inbox',
    '/Login',
    ' /inbox',
    '/inbox\nx',
  ])('refuses %s and goes to the root: no open redirect, no loop', (returnTo) => {
    expect(signedInDestination(returnTo)).toBe('/');
    expect(signedInDestination(returnTo, '#escalations')).toBe('/');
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
