/** Header carrying a service API key. Server-to-server only: never bundle a key for browsers. */
export const API_KEY_HEADER = 'X-API-Key';

export type TasukeAuth =
  /** Agent or customer token: Nuxt BFF, widget, product fronts. `getToken` runs on every request. */
  | { readonly type: 'bearer'; readonly getToken: () => string | Promise<string> }
  /** Product API key, sent in `X-API-Key`. Servers only. */
  | { readonly type: 'apiKey'; readonly key: string };

export interface TasukeClientOptions {
  /** Origin (and optional prefix) of the API, for example `https://desk.example.com`. */
  readonly baseUrl: string;
  readonly auth: TasukeAuth;
  /** Custom `fetch` (tests, proxies, polyfills). Defaults to the global one at call time. */
  readonly fetch?: typeof fetch;
}

export interface ClientContext {
  readonly baseUrl: string;
  readonly auth: TasukeAuth;
  readonly fetch: typeof fetch;
}

// The generated functions call the module-level mutator `tasukeFetch`, which cannot receive the client
// as an argument. `runWithClient` publishes the context synchronously for the duration of the call and
// the mutator captures it in its first synchronous step, before any `await`. Concurrent clients are safe
// because JavaScript runs that window to completion; `client.spec.ts` pins it.
let current: ClientContext | undefined;

export function runWithClient<T>(context: ClientContext, call: () => T): T {
  const previous = current;
  current = context;
  try {
    return call();
  } finally {
    current = previous;
  }
}

export function currentClient(): ClientContext {
  if (current === undefined) {
    throw new Error('Tasuke SDK endpoint called outside a client: use the functions returned by createClient()');
  }
  return current;
}
