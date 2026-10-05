import * as endpoints from './generated/endpoints.js';
import { runWithClient } from './http/client-context.js';
import type { ClientContext, TasukeClientOptions } from './http/client-context.js';

type AnyFunction = (...args: never[]) => unknown;
type Endpoints = typeof endpoints;
export type TasukeClient = { [K in keyof Endpoints as Endpoints[K] extends AnyFunction ? K : never]: Endpoints[K] };

/**
 * Creates a client bound to one base URL and one authentication. Every generated operation is a method
 * of the returned object; failures are exceptions (`TasukeApiError`, `TasukeNetworkError`).
 */
export function createClient(options: TasukeClientOptions): TasukeClient {
  if (options.productKey !== undefined) {
    if (options.auth.type !== 'bearer') throw new TypeError('productKey goes with bearer auth: an API key belongs to its product by itself');
    if (options.productKey.trim() === '') throw new TypeError('productKey cannot be blank');
  }
  const context: ClientContext = {
    baseUrl: options.baseUrl,
    auth: options.auth,
    ...(options.productKey === undefined ? {} : { productKey: options.productKey }),
    fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),
  };
  const client: Record<string, unknown> = {};
  for (const [name, member] of Object.entries(endpoints)) {
    if (typeof member === 'function') {
      client[name] = (...args: unknown[]) => runWithClient(context, () => (member as (...a: unknown[]) => unknown)(...args));
    }
  }
  return client as TasukeClient;
}
