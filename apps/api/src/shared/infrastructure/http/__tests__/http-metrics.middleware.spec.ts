import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { FakeMetrics } from '../../../../../test/fakes/fake-metrics.js';
import { HTTP_REQUEST_DURATION, httpMetricsMiddleware } from '../http-metrics.middleware.js';

interface FakeRequest {
  method: string;
  baseUrl: string;
  originalUrl: string;
  route?: { path: unknown };
}

/** One request through the middleware: `answer` plays the router (it may set the route) and the response's end. */
function serve(metrics: FakeMetrics, request: FakeRequest, statusCode: number, elapsedMs: number, answer: (req: FakeRequest) => void = () => undefined): void {
  let now = 1000;
  const response = Object.assign(new EventEmitter(), { statusCode });
  const middleware = httpMetricsMiddleware(metrics, () => now);
  let nextCalled = false;
  middleware(request, response, () => {
    nextCalled = true;
  });
  expect(nextCalled).toBe(true);
  answer(request);
  now += elapsedMs;
  response.emit('finish');
}

describe('httpMetricsMiddleware: request durations by method, route template and status class', () => {
  it('records the route template, never the path the client sent', () => {
    const metrics = new FakeMetrics();
    serve(metrics, { method: 'GET', baseUrl: '', originalUrl: '/v1/tickets/0190f3a2-0000-7000-8000-000000000001?q=jane@example.test' }, 200, 250, (req) => {
      req.route = { path: '/v1/tickets/:ticketId' };
    });

    expect(metrics.observed(HTTP_REQUEST_DURATION, { method: 'GET', route: '/v1/tickets/:ticketId', status_class: '2xx' })).toEqual([0.25]);
    expect(metrics.seriesKeys().join()).not.toMatch(/0190f3a2|example\.test/);
  });

  it('records a request no route matched as unmatched', () => {
    const metrics = new FakeMetrics();
    serve(metrics, { method: 'GET', baseUrl: '', originalUrl: '/v1/contacts/jane@example.test' }, 404, 3);
    expect(metrics.observed(HTTP_REQUEST_DURATION, { method: 'GET', route: 'unmatched', status_class: '4xx' })).toEqual([0.003]);
  });

  it('records a request only a wildcard route caught (the not-found answer) as unmatched', () => {
    const metrics = new FakeMetrics();
    serve(metrics, { method: 'GET', baseUrl: '', originalUrl: '/v1/nothing/jane@example.test', route: { path: '/{*path}' } }, 404, 1);
    expect(metrics.observed(HTTP_REQUEST_DURATION, { method: 'GET', route: 'unmatched', status_class: '4xx' })).toEqual([0.001]);
  });

  it('joins the base URL of a mounted router and folds an unusual method into other', () => {
    const metrics = new FakeMetrics();
    serve(metrics, { method: 'PROPFIND', baseUrl: '/v1', originalUrl: '/v1/x', route: { path: '/x' } }, 503, 1);
    expect(metrics.observed(HTTP_REQUEST_DURATION, { method: 'other', route: '/v1/x', status_class: '5xx' })).toEqual([0.001]);
  });

  it('records nothing for a request whose client went away before the answer', () => {
    const metrics = new FakeMetrics();
    const response = Object.assign(new EventEmitter(), { statusCode: 200 });
    httpMetricsMiddleware(metrics, () => 0)({ method: 'GET', baseUrl: '', originalUrl: '/v1/health' } as never, response, () => undefined);
    response.emit('close');
    expect(metrics.seriesKeys()).toEqual([]);
  });
});
