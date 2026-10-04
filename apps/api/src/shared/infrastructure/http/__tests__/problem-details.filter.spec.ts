import type { ArgumentsHost } from '@nestjs/common';
import { BadRequestException } from '@nestjs/common';
import type { HttpAdapterHost } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { ConcurrencyError } from '../../../kernel/domain-error.js';
import { classifyException, ProblemDetailsFilter } from '../problem-details.filter.js';
import { DomainProblemException, ValidationProblemException } from '../problem-exceptions.js';

function harness(traceId?: () => string | undefined) {
  const reply = vi.fn();
  const setHeader = vi.fn();
  const host = {
    httpAdapter: { getRequestUrl: () => '/v1/tickets/t-1?email=canary@example.test', reply, setHeader },
  } as unknown as HttpAdapterHost;
  const filter = new ProblemDetailsFilter(host, 'https://desk.example.com/problems', traceId);
  const args = {
    switchToHttp: () => ({ getRequest: () => ({}), getResponse: () => ({}) }),
  } as unknown as ArgumentsHost;
  return { filter, args, reply, setHeader };
}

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

  it('adds the trace id when a source provides one', () => {
    const { filter, args, reply } = harness(() => '4bf92f3577b34da6a3ce929d0e0e4736');
    filter.catch(new Error('boom'), args);
    expect((reply.mock.calls[0] as [unknown, { traceId: string }])[1].traceId).toBe('4bf92f3577b34da6a3ce929d0e0e4736');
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
    ['a plain Error', new Error('x'), 'unknown'],
    ['a thrown string', 'boom', 'unknown'],
    ['null', null, 'unknown'],
  ])('classifies %s', (_, exception, kind) => {
    expect(classifyException(exception).kind).toBe(kind);
  });
});
