import { NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { problemRowFor } from '../../../../shared/infrastructure/http/domain-error-problems.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import type { LinearWebhookDecision, LinearWebhookRequest } from '../../webhooks/linear-webhook-gate.js';
import type { RequestWithLinearRawBody } from '../../webhooks/linear-webhook-raw-body.js';
import { LinearWebhooksController } from '../linear-webhooks.controller.js';

const DELIVERY = '3f1e4d2c-6b7a-4c8d-9e0f-1a2b3c4d5e6f';

/** A response that remembers what the controller wrote. */
const response = () => {
  const written: Array<{ status: number; ended: boolean }> = [];
  return {
    written,
    status: (code: number) => {
      const entry = { status: code, ended: false };
      written.push(entry);
      return { end: () => void (entry.ended = true) };
    },
  };
};

const requestWith = (headers: Record<string, string> = {}): RequestWithLinearRawBody =>
  ({ headers: { 'linear-signature': 'sig', 'linear-delivery': DELIVERY, ...headers }, linearRawBody: { bytes: Buffer.from('{}'), tooLarge: false } }) as unknown as RequestWithLinearRawBody;

const controllerOf = (admit: (request: LinearWebhookRequest) => Promise<LinearWebhookDecision>, logger = new FakeAppLogger()) =>
  new LinearWebhooksController({ admit }, logger);

/** The status of what the controller threw, as the Problem Details filter answers it. */
const statusOf = (error: unknown): number | undefined => {
  if (error instanceof DomainProblemException) return problemRowFor(error.domainError)?.status;
  if (error instanceof NotFoundException) return error.getStatus();
  return undefined;
};

/** Review R3-controller-untested: the controller only translates the gate's decision into the answer Linear's retries and disabling depend on. */
describe('LinearWebhooksController', () => {
  it('hands the gate the raw body and the two headers', async () => {
    const seen: LinearWebhookRequest[] = [];
    await controllerOf((request) => {
      seen.push(request);
      return Promise.resolve({ kind: 'answered', outcome: 'ACCEPTED' });
    }).receive(requestWith(), response());

    expect(seen).toEqual([{ rawBody: { bytes: Buffer.from('{}'), tooLarge: false }, signature: 'sig', deliveryId: DELIVERY }]);
  });

  it.each(['ACCEPTED', 'DUPLICATE', 'IGNORED', 'UNKNOWN_WORKSPACE', 'UNHANDLED', 'UNREADABLE'] as const)('answers a delivery the gate answered (%s) 200 with no body', async (outcome) => {
    const reply = response();

    await controllerOf(() => Promise.resolve({ kind: 'answered', outcome })).receive(requestWith(), reply);

    expect(reply.written).toEqual([{ status: 200, ended: true }]);
  });

  it.each([
    ['closed (no signing secret): the 404 of a route that does not exist', { kind: 'closed' } as const, 404, undefined],
    ['rejected: a 401 Problem that says nothing more', { kind: 'rejected' } as const, 401, 'LINEAR_WEBHOOK_REJECTED'],
    ['too large: a 413 Problem', { kind: 'tooLarge' } as const, 413, 'LINEAR_WEBHOOK_TOO_LARGE'],
  ])('answers a delivery the gate found %s', async (_, decision, status, code) => {
    const reply = response();

    const thrown = await controllerOf(() => Promise.resolve(decision))
      .receive(requestWith(), reply)
      .then(() => undefined, (error: unknown) => error);

    expect(statusOf(thrown)).toBe(status);
    if (code !== undefined) expect((thrown as DomainProblemException).domainError.code).toBe(code);
    expect(reply.written).toEqual([]);
  });

  it('logs a fault of the gate with its class and the delivery id, and lets it through as a 500 for Linear to retry', async () => {
    const logger = new FakeAppLogger();
    const fault = new TypeError('Secret comment body');

    await expect(controllerOf(() => Promise.reject(fault), logger).receive(requestWith(), response())).rejects.toBe(fault);

    expect(logger.errors).toEqual([{ event: 'linear_webhook_failed', fields: { errorName: 'TypeError', deliveryId: DELIVERY } }]);
  });

  it('logs the delivery id of a fault only when it is a UUID v4, in lower case, never other text of the header', async () => {
    const logger = new FakeAppLogger();
    const fail = () => Promise.reject(new Error('boom'));

    await controllerOf(fail, logger).receive(requestWith({ 'linear-delivery': DELIVERY.toUpperCase() }), response()).catch(() => undefined);
    await controllerOf(fail, logger).receive(requestWith({ 'linear-delivery': 'grace@example.com' }), response()).catch(() => undefined);

    expect(logger.errors).toEqual([
      { event: 'linear_webhook_failed', fields: { errorName: 'Error', deliveryId: DELIVERY } },
      { event: 'linear_webhook_failed', fields: { errorName: 'Error' } },
    ]);
  });
});
