import type { EventEmitter } from 'node:events';
import { performance } from 'node:perf_hooks';
import { histogram, UNMATCHED_ROUTE } from '../../application/metrics.js';
import type { Metrics } from '../../application/metrics.js';

const METHODS = ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'];
const STATUS_CLASSES = ['1xx', '2xx', '3xx', '4xx', '5xx'];

/** Its `_count` is the number of requests: one series answers both "how many" and "how long". */
export const HTTP_REQUEST_DURATION = histogram(
  'tasuke_http_server_request_duration_seconds',
  'Time the API took to answer an HTTP request, by method, route template and status class.',
  { method: { oneOf: METHODS }, route: { shape: 'route' }, status_class: { oneOf: STATUS_CLASSES } },
  [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10],
);

/** What the middleware reads of Express's request and response. */
interface RoutedRequest {
  readonly method: string;
  readonly baseUrl: string;
  readonly route?: { readonly path?: unknown };
}
type AnsweredResponse = EventEmitter & { readonly statusCode: number };

/**
 * Times every request of the API's port and records it under the route template the router matched (`/v1/tickets/:ticketId`), never the path the client
 * sent: a path can hold an id or an address (golden rule 7) and would make a series per request. A request no route matched, or only a wildcard one, is `unmatched`. A request whose
 * client went away before the answer (`close` without `finish`) is not recorded. Registered before the routes (`configureApp`).
 */
export function httpMetricsMiddleware(metrics: Metrics, now: () => number = () => performance.now()) {
  return (request: RoutedRequest, response: AnsweredResponse, next: () => void): void => {
    const started = now();
    response.once('finish', () => {
      const path = request.route?.path;
      metrics.observe(HTTP_REQUEST_DURATION, (now() - started) / 1000, {
        method: request.method,
        // A wildcard route (`/{*path}`, Nest's answer to a path no controller declares) is no template of its own: unmatched as well.
        route: typeof path === 'string' && !path.includes('*') ? `${request.baseUrl}${path}` : UNMATCHED_ROUTE,
        status_class: `${String(Math.floor(response.statusCode / 100))}xx`,
      });
    });
    next();
  };
}
