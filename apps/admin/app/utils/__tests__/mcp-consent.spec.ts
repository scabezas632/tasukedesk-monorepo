import { describe, expect, it } from 'vitest';
import { isConsentRedirect, isLoopbackHost, isRetryableMcpFailure, isSignInLocation, mcpErrorLocation, mcpErrorReferenceOf, mcpFailureReferenceOf, mcpScopeKeyOf } from '../mcp-consent';

/** ADR-0103 §2, §7, §8: what the consent page checks before it sends the browser anywhere, and what its error page shows. */
describe('where a decision may send the browser (isConsentRedirect)', () => {
  it.each([
    ['https to the host the consent showed', 'https://claude.ai/api/mcp/auth_callback?code=c', 'claude.ai'],
    ['http to localhost on the port the consent showed (Claude Code)', 'http://localhost:53682/callback?code=c', 'localhost:53682'],
    ['http to 127.0.0.1 on another port the consent showed', 'http://127.0.0.1:8080/callback?error=access_denied', '127.0.0.1:8080'],
    ['http to the IPv6 loopback', 'http://[::1]:9000/callback?code=c', '[::1]:9000'],
  ])('accepts %s', (_label, value, host) => {
    expect(isConsentRedirect(value, host)).toBe(true);
  });

  it.each([
    ['another port of this computer than the consent showed', 'http://localhost:53683/callback', 'localhost:53682'],
    ['another host', 'https://evil.example/callback', 'claude.ai'],
    ['plain http to a website', 'http://claude.ai/api/mcp/auth_callback', 'claude.ai'],
    ['plain http to a name that only looks local', 'http://localhost.evil.example:53682/callback', 'localhost.evil.example:53682'],
    ['credentials in the address', 'https://user:pass@claude.ai/cb', 'claude.ai'],
    ['a relative address', '/inbox', 'claude.ai'],
    ['a script address', 'javascript:alert(1)', 'claude.ai'],
    ['no text', 42, 'claude.ai'],
  ])('refuses %s', (_label, value, host) => {
    expect(isConsentRedirect(value, host)).toBe(false);
  });
});

describe('where the sign-in of a consent may send the browser (isSignInLocation)', () => {
  it.each(['https://accounts.google.com/o/oauth2/v2/auth?state=s', 'http://127.0.0.1:4010/tasuke/sso?state=s', 'http://localhost:4010/oidc/authorize?state=s'])('accepts the provider address %s', (value) => {
    expect(isSignInLocation(value)).toBe(true);
  });

  it.each(['/inbox', 'javascript:alert(1)', 'http://idp.example.com/authorize', 'https://user:pass@idp.example.com/authorize', 'data:text/html,hi', '', undefined])('refuses %s', (value) => {
    expect(isSignInLocation(value)).toBe(false);
  });
});

describe('a host of this computer (isLoopbackHost)', () => {
  it.each([['localhost:53682', true], ['127.0.0.1', true], ['[::1]:9000', true], ['claude.ai', false], ['localhost.evil.example', false]])('%s → %s', (host, loopback) => {
    expect(isLoopbackHost(host)).toBe(loopback);
  });
});

describe('the reference the error page shows (mcpErrorReferenceOf)', () => {
  it('groups the BFF’s reference and the API’s the same way: blocks of four joined by spaces, a character neither alphabet has', () => {
    expect(mcpErrorReferenceOf('K7Q29FD4')).toBe('K7Q2 9FD4');
    expect(mcpErrorReferenceOf('aB3_x-9QwErT')).toBe('aB3_ x-9Q wErT');
  });

  it.each(['K7Q29FD4', 'aB3_x-9QwErT', '----____----', '-a-b-c-d-e-f'])('gives back exactly the logged %s once its spaces are removed', (logged) => {
    expect(mcpErrorReferenceOf(logged)?.replaceAll(' ', '')).toBe(logged);
  });

  it.each(['<script>', 'k7q29fd4', 'a'.repeat(13), '', undefined])('shows none for %s', (value) => {
    expect(mcpErrorReferenceOf(value)).toBeUndefined();
  });
});

describe('the words of a scope (mcpScopeKeyOf)', () => {
  it('names the copy of a scope of the MCP by its name', () => {
    expect(mcpScopeKeyOf('mcp:tickets')).toBe('auth.mcp.consent.scopes.tickets');
  });

  it.each(['tickets', 'mcp:', 'mcp:a.b', 'mcp:Tickets', 'other:tickets'])('has no copy for %s, which the consent then calls a permission it does not know', (scope) => {
    expect(mcpScopeKeyOf(scope)).toBeUndefined();
  });
});

describe('whether a failed decision may be tried again (isRetryableMcpFailure)', () => {
  const failed = (data: unknown) => Object.assign(new Error('refused'), { data: { data } });

  it('is true only when the BFF said so with `retryable: true`', () => {
    expect(isRetryableMcpFailure(failed({ code: 'MCP_AUTHORIZATION_FAILED', reference: 'ABCD2345', retryable: true }))).toBe(true);
  });

  it.each([
    ['no mark', failed({ code: 'MCP_AUTHORIZATION_FAILED', reference: 'ABCD2345' })],
    ['a mark that is not true', failed({ retryable: 'true' })],
    ['no data', new Error('offline')],
    ['nothing', undefined],
  ])('is false with %s', (_label, error) => {
    expect(isRetryableMcpFailure(error)).toBe(false);
  });
});

describe('the reference of a failure the BFF answered (mcpFailureReferenceOf, mcpErrorLocation)', () => {
  const failed = (data: unknown) => Object.assign(new Error('refused'), { data: { data } });

  it('is the BFF\'s reference as its log carries it, and the error page gets it in its address', () => {
    expect(mcpFailureReferenceOf(failed({ reference: 'ABCD2345', retryable: true }))).toBe('ABCD2345');
    expect(mcpErrorLocation(failed({ reference: 'ABCD2345' }))).toEqual({ path: '/oauth/error', query: { reference: 'ABCD2345' } });
  });

  it.each([
    ['a value of another shape', failed({ reference: 'ABCD 2345' })],
    ['no reference', failed({ retryable: true })],
    ['no data', new Error('offline')],
  ])('is none with %s', (_label, error) => {
    expect(mcpFailureReferenceOf(error)).toBeUndefined();
    expect(mcpErrorLocation(error)).toEqual({ path: '/oauth/error', query: {} });
  });
});
