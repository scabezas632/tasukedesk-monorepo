import type { ArgumentsHost } from '@nestjs/common';
import { BadRequestException, HttpException, Logger } from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MockInstance } from 'vitest';
import { IdentityProviderUnavailableError, RateLimitedError } from '../../../../identity/domain/identity.errors.js';
import { InvalidProductDataError } from '../../../../products/domain/product.errors.js';
import { ConcurrencyError } from '../../../kernel/domain-error.js';
import { classifyException, ProblemDetailsFilter, RETRY_AFTER_SECONDS } from '../problem-details.filter.js';
import { DomainProblemException, ValidationProblemException } from '../problem-exceptions.js';

function harness(traceId?: () => string | undefined, headersSent = false) {
  const reply = vi.fn();
  const setHeader = vi.fn();
  const end = vi.fn();
  const host = {
    httpAdapter: {
      getRequestUrl: () => '/v1/tickets/t-1?email=canary@example.test',
      isHeadersSent: () => headersSent,
      reply,
      setHeader,
      end,
    },
  } as unknown as HttpAdapterHost;
  const filter = new ProblemDetailsFilter(host, 'https://desk.example.com/problems', traceId);
  const args = {
    switchToHttp: () => ({ getRequest: () => ({}), getResponse: () => ({}) }),
  } as unknown as ArgumentsHost;
  return { filter, args, reply, setHeader, end };
}

let errorLog: MockInstance<Logger['error']>;
let warnLog: MockInstance<Logger['warn']>;

beforeEach(() => {
  errorLog = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
  warnLog = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('ProblemDetailsFilter', () => {
  it('writes the problem with its content type, status and a query-free instance', () => {
    const { filter, args, reply, setHeader } = harness();
    filter.catch(new DomainProblemException(new ConcurrencyError('Ticket', 't-1')), args);
    expect(setHeader).toHaveBeenCalledWith(expect.anything(), 'Content-Type', 'application/problem+json');
    const [, body, status] = reply.mock.calls[0] as [unknown, Record<string, unknown>, number];
    expect(status).toBe(409);
    expect(body).toMatchObject({ instance: '/v1/tickets/t-1', code: 'CONCURRENT_MODIFICATION' });
    expect(body).not.toHaveProperty('traceId');
  });

  it('logs a field member that breaks the contract, by code only, and leaves it out of the body', () => {
    class NonConformingError extends InvalidProductDataError {
      constructor() {
        super('name');
        Object.defineProperty(this, 'problemField', { value: { field: 'canary@example.test' } });
      }
    }
    const { filter, args, reply } = harness();
    filter.catch(new DomainProblemException(new NonConformingError()), args);
    const [, body] = reply.mock.calls[0] as [unknown, Record<string, unknown>, number];
    expect(body).not.toHaveProperty('field');
    expect(warnLog).toHaveBeenCalledWith('problem_field_dropped code=INVALID_PRODUCT_DATA');
    expect(JSON.stringify(warnLog.mock.calls)).not.toContain('canary');
  });

  it('sets the response headers a domain problem asks for (a 401 challenge), and only those', () => {
    const { filter, args, setHeader } = harness();
    filter.catch(new DomainProblemException(new ConcurrencyError('Ticket', 't-1'), { 'WWW-Authenticate': 'Bearer' }), args);
    expect(setHeader).toHaveBeenCalledWith(expect.anything(), 'WWW-Authenticate', 'Bearer');
    expect(setHeader).toHaveBeenCalledTimes(2); // Content-Type and the challenge
    const plain = harness();
    plain.filter.catch(new DomainProblemException(new ConcurrencyError('Ticket', 't-1')), plain.args);
    expect(plain.setHeader).toHaveBeenCalledTimes(1);
  });

  it('tells the client when to retry a 503 (RFC 9110 Retry-After, a small fixed number of seconds), and only a 503', () => {
    const unavailable = harness();
    unavailable.filter.catch(new DomainProblemException(new IdentityProviderUnavailableError('google', 'JWKS_TIMEOUT')), unavailable.args);
    expect(unavailable.setHeader).toHaveBeenCalledWith(expect.anything(), 'Retry-After', RETRY_AFTER_SECONDS);
    expect(RETRY_AFTER_SECONDS).toMatch(/^[1-9]\d?$/); // delta-seconds, small
    const conflict = harness();
    conflict.filter.catch(new DomainProblemException(new ConcurrencyError('Ticket', 't-1')), conflict.args);
    expect(conflict.setHeader).not.toHaveBeenCalledWith(expect.anything(), 'Retry-After', expect.anything());
  });

  it('does not overwrite a Retry-After the problem already carries', () => {
    const { filter, args, setHeader } = harness();
    filter.catch(new DomainProblemException(new IdentityProviderUnavailableError('google', 'JWKS_TIMEOUT'), { 'Retry-After': '5' }), args);
    expect(setHeader.mock.calls.filter(([, name]) => name === 'Retry-After')).toEqual([[expect.anything(), 'Retry-After', '5']]);
  });

  // RFC 6585 / RFC 9110: a 429 says when to come back. The wait is the guard's own (what is left of the client's window), so the filter writes what the problem carries.
  it('answers a rate limited client with a 429 and the Retry-After it carries, naming nobody', () => {
    const { filter, args, reply, setHeader } = harness();
    filter.catch(new DomainProblemException(new RateLimitedError(37), { 'Retry-After': '37' }), args);
    const [, body, status] = reply.mock.calls[0] as [unknown, Record<string, unknown>, number];
    expect(status).toBe(429);
    expect(body).toMatchObject({ status: 429, code: 'RATE_LIMITED', title: 'Too many requests', detail: 'Too many requests' });
    expect(setHeader.mock.calls.filter(([, name]) => name === 'Retry-After')).toEqual([[expect.anything(), 'Retry-After', '37']]);
    expect(JSON.stringify(body)).not.toContain('37'); // the wait is the header's, not part of the problem
  });

  it('adds the trace id when a source provides one', () => {
    const { filter, args, reply } = harness(() => '4bf92f3577b34da6a3ce929d0e0e4736');
    filter.catch(new Error('boom'), args);
    expect((reply.mock.calls[0] as [unknown, { traceId: string }])[1].traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
  });

  it('never logs the message of an unexpected error, only its stack frames', () => {
    const { filter, args } = harness();
    filter.catch(new Error('E11000 duplicate key { email: "canary@example.test" }'), args);
    expect(errorLog).toHaveBeenCalledTimes(1);
    const logged = JSON.stringify(errorLog.mock.calls);
    expect(logged).not.toContain('canary@example.test');
    expect(logged).not.toContain('E11000');
    expect(logged).toContain('request_failed status=500');
    expect(logged).toContain('error=Error');
    expect(logged).toMatch(/\bat /); // the frames are still there for debugging
  });

  it.each([
    ['a numeric driver code', Object.assign(new Error('E11000 dup key { email: "canary@example.test" }'), { code: 11000 }), 'errorCode=11000'],
    ['a Node system code', Object.assign(new Error('connect ECONNREFUSED 10.0.0.1:27017'), { code: 'ECONNREFUSED' }), 'errorCode=ECONNREFUSED'],
  ])('logs only the safe code of %s so a 5xx stays diagnosable', (_, error, expected) => {
    const { filter, args } = harness();
    filter.catch(error, args);
    const logged = JSON.stringify(errorLog.mock.calls);
    expect(logged).toContain(expected);
    expect(logged).not.toContain('canary@example.test');
    expect(logged).not.toContain('10.0.0.1');
  });

  it.each([
    ['a free-text code', Object.assign(new Error('x'), { code: 'user canary@example.test not found' })],
    ['an object code', Object.assign(new Error('x'), { code: { email: 'canary@example.test' } })],
  ])('drops %s instead of logging it', (_, error) => {
    const { filter, args } = harness();
    filter.catch(error, args);
    const logged = JSON.stringify(errorLog.mock.calls);
    expect(logged).not.toContain('canary');
    expect(logged).not.toContain('errorCode');
  });

  it('does not write a second response when the headers were already sent', () => {
    const { filter, args, reply, setHeader, end } = harness(undefined, true);
    filter.catch(new Error('late failure'), args);
    expect(setHeader).not.toHaveBeenCalled();
    expect(reply).not.toHaveBeenCalled();
    expect(end).toHaveBeenCalledTimes(1);
  });
});

describe('classifyException', () => {
  it.each([
    ['a domain problem exception', new DomainProblemException(new ConcurrencyError('T', '1')), 'domain'],
    ['a DomainError thrown by mistake', new ConcurrencyError('T', '1'), 'domain'],
    ['a validation exception', new ValidationProblemException([]), 'validation'],
    ['a Nest HttpException', new BadRequestException(), 'http'],
    ['an http-errors style 4xx', Object.assign(new Error('x'), { status: 413 }), 'http'],
    ['an http-errors style 5xx', Object.assign(new Error('x'), { status: 502 }), 'unknown'],
    ['an HttpException with a non-error status', new HttpException('moved', 302), 'unknown'],
    ['an HttpException with an out-of-range status', new HttpException('odd', 700), 'unknown'],
    ['a plain Error', new Error('x'), 'unknown'],
    ['a thrown string', 'boom', 'unknown'],
    ['null', null, 'unknown'],
  ])('classifies %s', (_, exception, kind) => {
    expect(classifyException(exception).kind).toBe(kind);
  });
});
