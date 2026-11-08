import { BadRequestException, NotFoundException, PayloadTooLargeException } from '@nestjs/common';
import type { ArgumentsHost } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { OAuthErrorFilter, OAuthHttpException } from '../oauth-error.filter.js';

const answered = (exception: unknown) => {
  const response = { statusCode: 0, headers: {} as Record<string, string>, body: undefined as unknown, headersSent: false };
  const res = {
    headersSent: false,
    status: (code: number) => ((response.statusCode = code), res),
    setHeader: (name: string, value: string) => (response.headers[name] = value),
    json: (body: unknown) => (response.body = body),
    end: () => undefined,
  };
  const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => ({}) }) } as unknown as ArgumentsHost;
  new OAuthErrorFilter().catch(exception, host);
  return response;
};

describe('OAuthErrorFilter (ADR-0103 §4: RFC 6749 errors on the OAuth routes, never Problem Details)', () => {
  it('writes the error body, its status and headers, and no-store', () => {
    expect(answered(new OAuthHttpException(429, { error: 'temporarily_unavailable' }, { 'Retry-After': '7' }))).toEqual({
      statusCode: 429,
      headers: { 'Cache-Control': 'no-store', Pragma: 'no-cache', 'Retry-After': '7' },
      body: { error: 'temporarily_unavailable' },
      headersSent: false,
    });
  });

  it('turns a refusal of the framework into invalid_request, keeping 404 and 413', () => {
    expect([answered(new BadRequestException()).statusCode, answered(new BadRequestException()).body]).toEqual([400, { error: 'invalid_request' }]);
    expect(answered(new PayloadTooLargeException()).statusCode).toBe(413);
    expect(answered(new NotFoundException()).statusCode).toBe(404);
  });

  it('answers server_error for anything else, telling nothing of it', () => {
    const response = answered(new Error('code=abc verifier=xyz'));
    expect([response.statusCode, response.body]).toEqual([500, { error: 'server_error' }]);
  });
});
