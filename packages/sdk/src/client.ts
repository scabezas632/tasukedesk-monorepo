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
  const context: ClientContext = {
    baseUrl: options.baseUrl,
    auth: options.auth,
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
