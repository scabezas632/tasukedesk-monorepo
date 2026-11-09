import { readFileSync } from 'node:fs';
import { TasukeApiError, TasukeNetworkError } from '@tasuke/sdk';
import type { H3Event } from 'h3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MCP_BROWSER_COOKIE, MCP_BROWSER_HEADER, failureReasonOf, isClientRedirect, mcpBrowserCookieOf, mcpDecision, mcpMarkerOf } from '../mcp-authorization';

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

/**
 * ADR-0103 §2 steps 4-5: one decision, outside Nuxt. The session of the consent is a fake whose `clear` is the CSRF token being forgotten; `createError` keeps
 * what the route would answer (its status and data).
 */
describe('a decision of the consent (mcpDecision)', () => {
  const T = 'tXn0aBcDeFgHiJkLmNoPqRsTuVwXyZ0123456789_-AB';
  const CLAUDE = 'https://claude.ai/api/mcp/auth_callback?code=c0de&state=st';
  const event = {} as H3Event;
  let clear: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    clear = vi.fn(() => Promise.resolve());
    vi.stubGlobal('createError', (input: { statusCode: number; data: unknown }) => Object.assign(new Error('refused'), input));
    vi.stubGlobal('useRuntimeConfig', () => ({ session: { password: 'p'.repeat(32) }, public: {} }));
    vi.stubGlobal('useSession', () => Promise.resolve({ data: {}, clear }));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  /** The data of the refusal a failed decision throws. */
  async function refusalOf(decision: Promise<unknown>): Promise<Record<string, unknown>> {
    const error: unknown = await decision.then(
      () => undefined,
      (thrown: unknown) => thrown,
    );
    expect(error).toMatchObject({ statusCode: 400 });
    return (error as { data: Record<string, unknown> }).data;
  }

  it('answers where to send the browser and forgets the sealed CSRF token', async () => {
    await expect(mcpDecision(event, 'approval', T, () => Promise.resolve({ redirectTo: CLAUDE }), { csrfTokenSealed: true })).resolves.toEqual({ redirectTo: CLAUDE });
    expect(clear).toHaveBeenCalledOnce();
  });

  it('touches no session when no CSRF token was sealed (a cancel before signing in)', async () => {
    await mcpDecision(event, 'denial', T, () => Promise.resolve({ redirectTo: CLAUDE }), { csrfTokenSealed: false });
    expect(clear).not.toHaveBeenCalled();
  });

  it.each([
    ['the API unreachable', new TasukeNetworkError('down')],
    ['a fault of the API', new TasukeApiError({ status: 503, code: 'UNKNOWN' })],
    ['the API’s brake', new TasukeApiError({ status: 429, code: 'RATE_LIMITED' })],
    ['a fault of the BFF', new Error('boom')],
  ])('after %s keeps the token and tells the page it may try again', async (_label, failure) => {
    const data = await refusalOf(mcpDecision(event, 'approval', T, () => Promise.reject(failure), { csrfTokenSealed: true }));
    expect(data).toMatchObject({ code: 'MCP_AUTHORIZATION_FAILED', retryable: true, reference: expect.any(String) });
    expect(clear).not.toHaveBeenCalled();
  });

  it('after a refusal of the API forgets the token and says nothing of trying again: that transaction is decided', async () => {
    const data = await refusalOf(mcpDecision(event, 'denial', T, () => Promise.reject(new TasukeApiError({ status: 400, code: 'MCP_AUTHORIZATION_FAILED' })), { csrfTokenSealed: true }));
    expect(data).toEqual({ code: 'MCP_AUTHORIZATION_FAILED', reference: expect.any(String) });
    expect(clear).toHaveBeenCalledOnce();
  });

  it('refuses an answer that is no place to send the browser, for good', async () => {
    const data = await refusalOf(mcpDecision(event, 'approval', T, () => Promise.resolve({ redirectTo: '/inbox' }), { csrfTokenSealed: true }));
    expect(data).not.toHaveProperty('retryable');
    expect(clear).toHaveBeenCalledOnce();
  });
});
