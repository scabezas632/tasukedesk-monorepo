import { readFileSync } from 'node:fs';
import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import { MCP_BROWSER_COOKIE, MCP_BROWSER_HEADER, failureReasonOf, isClientRedirect, mcpBrowserCookieOf, mcpMarkerOf } from '../mcp-authorization';

/** The API's source of the names the BFF must match (the panel may import only the SDK, so it cannot import them). */
const contracts = readFileSync(new URL('../../../../../packages/contracts/src/mcp-oauth.ts', import.meta.url), 'utf8');

describe('the browser binding of an MCP authorization (ADR-0103 §2)', () => {
  it('names the binding cookie and the header exactly as the API does', () => {
    expect(contracts).toContain(`MCP_AUTHORIZATION_BROWSER_COOKIE = '${MCP_BROWSER_COOKIE}'`);
    expect(contracts).toContain(`MCP_AUTHORIZATION_BROWSER_HEADER = '${MCP_BROWSER_HEADER}'`);
    expect(contracts).toMatch(/BROWSER_COOKIE_TAG_LENGTH = 12;/);
    expect(contracts).toContain('`${MCP_AUTHORIZATION_BROWSER_COOKIE}-${transaction.slice(0, BROWSER_COOKIE_TAG_LENGTH)}`');
  });

  it('reads the cookie of the transaction in the consent URL: its first 12 characters name it', () => {
    expect(mcpBrowserCookieOf('abcdefghijklMNOPQRSTUVWXYZ0123456789_-abcdefg')).toBe('__Host-tasuke-mcp-authorization-abcdefghijkl');
  });
});

describe('the MCP marker of a sealed sign-in state', () => {
  const marker = { state: 's1', transaction: 't', browser: 'b' };

  it('is the marker when it was sealed with the same state', () => {
    expect(mcpMarkerOf({ state: 's1', mcp: marker })).toEqual(marker);
  });

  it.each([
    ['a later sign-in wrote another state', { state: 's2', mcp: marker }],
    ['no state', { mcp: marker }],
    ['no marker', { state: 's1' }],
  ])('is none when %s', (_label, sealed) => {
    expect(mcpMarkerOf(sealed)).toBeUndefined();
  });
});

describe('where a decision may send the browser', () => {
  it.each([
    'https://claude.ai/api/mcp/auth_callback?code=c&state=s&iss=https%3A%2F%2Facme.example',
    'http://localhost:53682/callback?code=c',
    'http://127.0.0.1:8080/callback?error=access_denied',
  ])('accepts the client redirect %s', (value) => {
    expect(isClientRedirect(value)).toBe(true);
  });

  it.each(['/inbox', '', 'javascript:alert(1)', 'http://claude.ai/api/mcp/auth_callback', 'https://user:pass@claude.ai/cb', 'data:text/html,hi', 42])('refuses %s', (value) => {
    expect(isClientRedirect(value)).toBe(false);
  });
});

describe('the reason a failure is logged with', () => {
  it('is the Problem code of the API, a network fault, or a fault of the BFF; never a detail', () => {
    expect(failureReasonOf(new TasukeApiError({ status: 400, code: 'MCP_AUTHORIZATION_FAILED', detail: 'secret detail' }))).toBe('MCP_AUTHORIZATION_FAILED');
    expect(failureReasonOf(new TasukeApiError({ status: 400, code: 'not a code <b>' }))).toBe('UNKNOWN');
    expect(failureReasonOf(new TasukeNetworkError('down'))).toBe('API_UNREACHABLE');
    expect(failureReasonOf(new Error('boom'))).toBe('BFF_FAULT');
  });
});
