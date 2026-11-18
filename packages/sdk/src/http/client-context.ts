/** Header carrying a service API key. Server-to-server only: never bundle a key for browsers. */
export const API_KEY_HEADER = 'X-API-Key';

/**
 * Header carrying the `product-key` of the widget: the product a customer's token is verified for (ADR-0023). It must equal
 * `PRODUCT_KEY_HEADER` of the API (`widget-key.headers.ts`, a test of the API fails when the two drift).
 */
export const PRODUCT_KEY_HEADER = 'product-key';

/**
 * Header carrying the `group-key` of a product group's widget, in place of `product-key` (ADR-0116 §2). It must equal `GROUP_KEY_HEADER` of the API
 * (`widget-key.headers.ts`, a test of the API fails when the two drift).
 */
export const GROUP_KEY_HEADER = 'group-key';

export type TasukeAuth =
  /** Agent or customer token: Nuxt BFF, widget, product fronts. `getToken` runs on every request. */
  | { readonly type: 'bearer'; readonly getToken: () => string | Promise<string> }
  /** Product API key, sent in `X-API-Key`. Servers only. */
  | { readonly type: 'apiKey'; readonly key: string }
  /** No credentials: the calls that exchange a credential of their own for a session (`authOpenSession`, `authRefreshSession`, `authRevokeSession`). Servers only. */
  | { readonly type: 'none' };

export interface TasukeClientOptions {
  /** Origin (and optional prefix) of the API, for example `https://desk.example.com`. */
  readonly baseUrl: string;
  readonly auth: TasukeAuth;
  /**
   * The `product-key` of the product a customer talks to, sent in every call next to their bearer token: the widget's way to say which
   * product's keys verify the token (ADR-0023). Only with `bearer` auth: an API key belongs to its product by itself. A call that sets its
   * own `product-key` header keeps it.
   */
  readonly productKey?: string;
  /**
   * The `group-key` of a product group's widget (ADR-0116 §2), sent in every call in place of the `product-key`: the group whose keys verify the customer's
   * token. Only with `bearer` auth, and never together with `productKey`. A call that sets its own `group-key` or `product-key` header keeps it.
   */
  readonly groupKey?: string;
  /** Custom `fetch` (tests, proxies, polyfills). Defaults to the global one at call time. */
  readonly fetch?: typeof fetch;
}

export interface ClientContext {
  readonly baseUrl: string;
  readonly auth: TasukeAuth;
  readonly productKey?: string;
  readonly groupKey?: string;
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
