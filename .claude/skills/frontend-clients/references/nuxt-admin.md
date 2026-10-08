# Nuxt admin panel (apps/admin): structure and patterns

Target: **Nuxt ~4.5.1** (Vue 3.5, Node 24 LTS), `@nuxtjs/i18n` 10.x, `nuxt-auth-utils` for the
sealed session, `@nuxt/test-utils` 4.x with Vitest for unit/component tests, Playwright for
flows (`playwright` skill). Rules in the main skill still apply: the admin is a **BFF and an
external consumer**: the browser calls Nuxt server routes, server routes call the Tasuke API
**only through `@tasuke/sdk`**, no tokens reach browser JavaScript, business rules stay in the
API, UI copy is i18n keys (Spanish first), permissions come from the API.

## What the source (generic hexagonal frontend) became

The generic template had `domain / application / infrastructure / ui` per feature. In Tasuke
the business domain is in the API, so the frontend keeps only the useful parts:

| Generic layer | In Tasuke admin |
|---|---|
| domain (entities, value objects, rules) | **Dropped.** Types come from `@tasuke/sdk`; no frontend copies of statuses, transitions, SLA or permission logic |
| application (use cases, ports) | **Dropped.** The BFF route is the use-case boundary; a thin composable per feature orchestrates calls |
| infrastructure (API client, adapters) | `server/api/**` (BFF routes using the SDK) and a tiny `api.ts` per feature wrapping `$fetch('/api/...')` |
| ui (components, pages, composables) | Kept: feature folders, containers/presentational components, composables |

If a rule seems to need frontend code ("can this ticket move to Solved?"), ask the API to
return the answer (`allowedTransitions`, `permissions`, a validation error) instead.

## Directory layout (Nuxt 4: `app/` is the source dir)

```
apps/admin/
  nuxt.config.ts
  app/                        # `~` alias points here
    app.vue  error.vue
    pages/                    # thin: route, layout, one container per page
    layouts/
    middleware/auth.global.ts # UX redirect only; the BFF enforces auth
    plugins/
    components/               # shared presentational components (no data fetching)
    composables/              # shared composables (useUndoableSend, useCan, usePagination)
    features/
      tickets/
        index.ts              # public exports of the feature
        api.ts                # $fetch wrappers for /api/tickets/**
        components/           # TicketListContainer.vue (container), TicketList.vue (presentational)
        composables/          # useTicketList.ts, useReplyComposer.ts
      workflows/  escalations/  settings/ ...
  server/                     # Nitro (BFF); not under app/
    api/                      # tickets/[id]/replies.post.ts, me.get.ts, ...
    middleware/               # origin-check.ts (CSRF), request id
    plugins/                  # session hooks
    utils/                    # tasuke.ts (SDK factory), errors.ts, validate.ts
  shared/                     # types/utils usable by app and server (admin-internal only)
  i18n/locales/               # es.json (default), en.json
  test/                       # Playwright
```

- `features/*` are **not** auto-routed; pages in `app/pages` import the feature container.
- Features never import each other. Shared code goes to `app/components`, `app/composables`
  or `shared/`; cross-feature communication is through props/events at the page level.
- To auto-import feature composables, add globs to `imports.dirs`
  (for example `'features/*/composables'`); keep components as explicit imports so boundaries
  stay visible in code review.
- Do not create `packages/` imports here. The only workspace dependency is `@tasuke/sdk`
  (see `monorepo` skill for the lint and CI guard).

## BFF: server routes call the API through the SDK

```ts
// server/utils/tasuke.ts
import { createClient } from '@tasuke/sdk';
import type { H3Event } from 'h3';

export async function useTasuke(event: H3Event) {
  const session = await requireUserSession(event); // 401 when there is no session
  const config = useRuntimeConfig(event);
  return createClient({
    baseUrl: config.tasukeApiUrl, // private runtime config: NUXT_TASUKE_API_URL
    auth: { type: 'bearer', getToken: () => freshAccessToken(event, session) },
  });
}
```

`freshAccessToken` reads the access token from the session's server-only `secure` data and,
when it is near expiry (refresh a minute or two early), refreshes it server-side with the API
session (`POST /v1/auth/sessions/refresh`, ADR-0040) and rewrites the session with
`setUserSession(event, { secure: { accessToken, refreshToken, ... } })`. Rules:
- The refresh token lives only in the encrypted httpOnly session (`secure`); it never reaches
  the browser, a response, a log or a client payload.
- Every refresh rotates it: the response carries a new access token AND a new refresh token, and
  the old one stops working, so ALWAYS store both from the response. A refresh that fails with
  401 ends the session (clear it and send the user to login); a 429 honors `Retry-After`.
- Serialize refreshes per session (a per-session in-flight promise): one call to the API per session at a time keeps the stored pair the latest one. (Two overlapping calls with the same token are harmless
  to the API, which answers both with the same pair; but a retired token that comes back after 30 seconds revokes the whole session, so the BFF must always hold the newest pair.)
- Retry a refresh ONCE, with the same refresh token, on a network error or a 5xx (the answer may have been lost after the API rotated). It is safe even when the original call is still running: the API
  derives the successor of a token from a server secret, so inside its 30 s grace both calls get the same pair and the session does not fork (R4 revised, ADR-0040). Do not retry a 401 (the session is over), a 409
  (not expected) or a 429. The retry belongs to the same serialized in-flight refresh, not to each waiting request (`server/utils/token-manager.ts`); a jittered delay before it is not needed.
- A session ends at `sessionExpiresAt` at the latest (10 hours by default) or after 2 idle hours;
  then the user logs in again. Logout calls `POST /v1/auth/sessions/revocation` with the refresh
  token and then `clearUserSession`.
The contract itself is the API's (`auth-and-identity`); do not invent endpoints here.

```ts
// server/api/tickets/[id]/replies.post.ts
import { z } from 'zod';

const body = z.object({ text: z.string().min(1).max(20_000) }); // shape only; the API validates and authorizes

export default defineEventHandler(async (event) => {
  const { id } = getRouterParams(event);
  const { text } = await readValidatedBody(event, body.parse);
  const tasuke = await useTasuke(event);
  try {
    return await tasuke.tickets.reply(id, { text }); // returns the SDK type (messageId, sendAt)
  } catch (err) {
    throw toH3Error(err);
  }
});
```

- Return SDK results as they are; `$fetch('/api/...')` infers the type from the handler, so
  pages get types without hand-written duplicates and without casts.
- Method names above are illustrative; use the generated SDK surface.
- `toH3Error` maps `TasukeApiError` to `createError({ statusCode: err.status, data })`, where
  `data` is the Problem Details payload (`type`, `title`, `detail`, `instance`, `code`, `traceId`,
  `errors`). The API's problem body is already PII-free, so the BFF forwards status and body
  as they are; the browser never sees tokens, server-side details or stack traces. Anything that
  is not a `TasukeApiError` is rethrown (a BFF fault, Nitro answers 500). Code in
  `errors-and-results/references/problem-details.md`.
- Validation in BFF routes is for malformed requests only. Authorization, invariants and
  workflow rules are the API's job (golden rule 9: authorization lives in use-case policies).
- Never expose the API base URL, tokens or API keys through `runtimeConfig.public`.

### Session

- `nuxt-auth-utils`: `setUserSession` seals the cookie; the `secure` field is only available
  in `server/` code. Store minimal `user` (id, display name, locale) and the tokens in `secure`.
  The cookie must stay under 4096 bytes. `NUXT_SESSION_PASSWORD` is a 32+ character secret
  from the environment.
- Verify the cookie flags in the module configuration: `HttpOnly`, `Secure` in production,
  `SameSite=Lax`.
- Login handlers perform the identity-provider flow, open a session with the verified identity
  (`POST /v1/auth/sessions`), then `setUserSession` with the access and refresh tokens. Logout
  revokes the API session (`POST /v1/auth/sessions/revocation`) and calls `clearUserSession`.
- A global route middleware redirects anonymous users to login (UX only). Every BFF route calls
  `requireUserSession` through `useTasuke`.

### Login flow (built in B1)

- `GET /api/auth/providers` lists `{ name, label }` of the providers in `NUXT_AGENT_PROVIDERS` (`ssoUrl` stays on the server). `GET /api/auth/login/:provider` seals a random
  `state` in a short-lived cookie (`tasuke-login`, `HttpOnly; Secure; SameSite=None; Path=/api/auth`: the provider hands the token over with a cross-site form POST, which a Lax cookie
  would not accompany) and redirects to the provider's `ssoUrl` with `state` and `redirect_uri` (`<panel origin>/api/auth/callback`).
- `POST /api/auth/callback` receives `state` + `subject_token` (the bridge contract, docs/09), compares the state with the cookie (constant time, cleared on first use), opens the API session
  through `@tasuke/sdk` (`auth: { type: 'none' }`), reads `GET /v1/me`, and seals `user` (id, display name) plus the tokens under `secure`. Any failure is a 303 to
  `/login?error=<CODE>[&retry=<s>]` with a code the login page has copy for (`errors.<CODE>`).
- Every BFF call for a user sends `X-Forwarded-For` with the end user's address: the socket address, or the entry `NUXT_TRUSTED_PROXY_HOPS` places from the right of the incoming header
  (0 by default: a client-sent header is never believed). `server/utils/client-address.ts` is the one place that decides.
- `server/utils/token-manager.ts` keeps one in-flight refresh per panel session (id of the sealed session) and answers a request that still carries the just-retired pair with the current one;
  `freshAccessToken` rewrites the sealed session; `callApi` repeats a call once after a forced refresh when the API answers 401, and ends the session (401 `SESSION_ENDED`) when the refresh is refused.
- A Nitro middleware (`02.auth-gate.ts`) answers 401 to an anonymous `/api/**` request and redirects an anonymous browser navigation to `/login`.

### CSRF and origin

Every mutating route under `/api/**` (except the provider's callback, which is cross-site by design and protected by its `state`) needs BOTH: an `Origin` equal to the panel's public
origin (`NUXT_PANEL_ORIGIN`, else the request's) and the custom header `x-tasuke-csrf`. `server/utils/csrf.ts` decides, `server/middleware/01.csrf.ts` applies it, and `useApi()`
(a `$fetch.create`) adds the header on the client. Why both: a browser always sends `Origin` on a POST, so a missing or foreign one is refused; the custom header cannot be added
cross-origin without a CORS preflight, which the BFF never grants, so it still holds if an `Origin` check is bypassed (a proxy that rewrites it). `SameSite=Lax` on the session cookie is a third layer.
Do not call `useUserSession().clear()` (a `DELETE` without the header): the logout route clears the cookie, then `fetch()` refreshes the client copy.

## Data fetching (Nuxt 4 behavior)

- **Reads in setup**: `useFetch('/api/tickets', { query })` (or `useAsyncData` with an explicit
  key and `$fetch`). **Mutations in handlers**: `$fetch` (`POST`, `PATCH`...), then `refresh()`
  or `refreshNuxtData(key)`.
- `data` is `undefined` before the first load (not `null`) and is a **shallow ref**; pass
  `deep: true` only when you mutate nested fields. Use `status` ('idle' | 'pending' | 'success'
  | 'error'); `pending` is a boolean convenience.
- Give shared reads explicit unique `key`s; keys are also how `refreshNuxtData` and
  deduplication work. Prefer `dedupe: 'defer'` for list screens that can be refreshed rapidly.
- Reactive `query`/`watch` re-fetch automatically. Nuxt 4.5 adds an `enabled` option to gate a
  fetch on a reactive condition instead of juggling `immediate`.
- Handlers receive an `AbortSignal` (`useAsyncData('k', (_, { signal }) => $fetch(url, { signal }))`);
  pass it through so navigation cancels in-flight requests.
- The admin runs with **`ssr: false`** (ADR-0012): data fetching happens only in the browser,
  against the BFF routes, with the session cookie sent automatically. Do not add
  `<ClientOnly>` / `import.meta.client` guards for SSR, and do not enable SSR, streaming or
  component islands. If a public page ever appears, enable SSR only for that route via
  `routeRules` and write a new ADR. Keep on the latest 4.5.x patch.
- Unauthenticated requests are stopped by a Nitro server middleware (redirect to login, or
  `401` for `/api/*`) before the SPA shell is served; the client-side route middleware is only
  a UX convenience, never the protection.
- Errors: handle `error.value?.data?.code` and show the message mapped from the i18n key
  `errors.<code>` (fallback `errors.UNKNOWN`); map `data.errors[].pointer` to form fields for
  `VALIDATION_FAILED`; never render `title` or `detail`; `traceId` may be shown as a support
  reference. Fatal route errors use `createError`/`showError` and `error.vue`.

## Components: containers and presentational

- **Container** (`*Container.vue`, in the feature): calls the feature composable, owns loading
  and error states, passes plain props down. Pages render containers only.
- **Presentational** (`components/` or the feature's): props in, events out, no fetching, no
  router, no session. Easy to test with `mountSuspended` or plain Vue Test Utils.
- Composables return `{ data, status, error, actions }`, keep local UI state (filters, dialogs)
  inside, and expose computed view helpers. No business predicates ("canBeSolved"): read them
  from API data.
- State: component-local first, then a feature composable with `useState` for cross-page
  state inside the feature. Do not add a global store for feature state; session data comes
  from `useUserSession()`.

### Permissions in the UI

The API returns what the actor can do (capabilities/permissions on `/api/me` and on resources).
A small composable exposes it, and components use it to **hide or disable** controls:

```ts
// app/composables/useCan.ts
export function useCan() {
  const { data: me } = useFetch('/api/me', { key: 'me' });
  return (permission: string, resource?: { permissions?: readonly string[] }) =>
    (resource?.permissions ?? me.value?.permissions ?? []).includes(permission);
}
```

Hiding is a courtesy. Every action still goes through the API, which decides.

### Delayed send with Undo

The panel shows a toast with a countdown, **Undo** and **Send now** (same use cases and wording
as Slack). The window length and `sendAt` come from the API response; the client only renders:

```ts
// app/composables/useUndoableSend.ts
export function useUndoableSend(sendAt: Ref<Date | null>) {
  const now = ref(Date.now());
  const timer = setInterval(() => (now.value = Date.now()), 250);
  onScopeDispose(() => clearInterval(timer));
  const remainingSeconds = computed(() =>
    sendAt.value ? Math.max(0, Math.ceil((sendAt.value.getTime() - now.value) / 1000)) : 0);
  return { remainingSeconds };
}
```

Undo and Send now call BFF routes; a `409` (already sent or cancelled) is shown as information,
not as a failure. Tests control time with `page.clock` (`playwright` skill).

## i18n (Spanish first)

- `@nuxtjs/i18n`: `modules: ['@nuxtjs/i18n']`, `i18n: { defaultLocale: 'es', strategy: 'no_prefix', locales: [{ code: 'es', file: 'es.json' }, { code: 'en', file: 'en.json' }] }`
  with files in `i18n/locales/` (module v10 layout). Check the module docs for option names
  when upgrading.
- Keys are `<feature>.<screen>.<element>` (`tickets.reply.send`), never sentence-as-key.
  Use `t()` in templates and `$d` / `$n` for dates and numbers; plurals via the message
  format, not string concatenation.
- API and BFF errors are **codes** (`code` in the Problem Details body); the UI maps
  `errors.<code>` to copy. `title` and `detail` are stable English strings for logs and support,
  not UI copy; no Spanish prose in server routes or in the API responses.
- Playwright resolves copy from the same catalog (`playwright` skill).
- Code, comments, identifiers and key names are English (CLAUDE.md language rules).

## Testing

| Target | Tooling |
|---|---|
| Presentational components, composables | Vitest + `@nuxt/test-utils` (`mountSuspended`, `mockNuxtImport`) |
| Components that call `/api/...` | `registerEndpoint('/api/tickets', handler)` to stub the BFF |
| BFF routes | Vitest with the Nuxt test environment or `setup({ server: true })` hitting routes, with the SDK client faked at the `useTasuke` seam |
| Critical flows (workflow editor, escalation, reply with undo) | Playwright (`playwright` skill) |

Follow `tdd-workflow`: write the failing test first; name tests as behavior. Contract between
BFF and API is covered by the SDK's own contract checks and generation check (`monorepo`).

## Checklist for a new screen

1. API supports it (endpoint, permissions, error codes) and the SDK is regenerated.
2. BFF route(s): `useTasuke`, shape validation, `toH3Error` (forwards the Problem Details).
3. Feature composable + container + presentational components; page is thin.
4. All text through i18n keys (es first, en added); errors via `errors.<code>`.
5. Permissions read from API data; no business rules duplicated.
6. Unit/component tests, plus a Playwright flow if it is a critical path.
