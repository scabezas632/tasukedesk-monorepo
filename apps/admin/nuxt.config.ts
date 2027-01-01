// Tasuke Desk admin panel: a SPA (ADR-0012) with a Nitro BFF. The browser never calls the API and never holds a token (auth-and-identity skill).
// Only @tasuke/sdk may be imported from the workspace (ADR-0009, enforced by lint and `pnpm check:boundaries`).
import type { NuxtModule } from 'nuxt/schema';
import { themeHeadScript } from './app/utils/theme-preference';
import { OAUTH_DISCOVERY_PATHS } from './server/utils/oauth-discovery-paths';

const production = process.env.NODE_ENV === 'production';

/**
 * The component catalog (`pages/_design.vue`, route `/_design`) exists only in development: in any other mode its page is taken out of the route table before the app is built, so it is
 * in neither the router nor the client files (test/design.spec.ts proves it on the build). A page is in the catalog when its path is `/_design` or below it.
 */
const catalogGate: NuxtModule = (_options, nuxt) => {
  nuxt.hook('pages:extend', (pages) => {
    if (nuxt.options.dev) return;
    for (let index = pages.length - 1; index >= 0; index--) if (/^\/_design(\/|$)/.test(pages[index]!.path)) pages.splice(index, 1);
  });
};

/**
 * The BFF routes Nitro's typed routes (`InternalApi`) keep: a `useFetch` without a type argument on one of them reads the answer's shape from the route's handler. Every
 * other route is left out, and its callers name the answer they expect (`api<Ticket>(url)`, `useFetch<Me>(url)`). Nitro matches a call against every key of `InternalApi`,
 * at a cost that grows with the square of their count: with all the BFF's routes in it (268) a single `useFetch` or `$fetch` reached TypeScript's instantiation limit
 * (TS2589, and the answers silently typed as errors), so the cost must not depend on how many routes the BFF has. Only leaf routes belong here: Nitro also matches a key as
 * a prefix, so a kept `/api/me` would answer the type and methods of `/api/me` for `/api/me/preferences` too.
 */
const TYPED_BFF_ROUTES: ReadonlySet<string> = new Set(['/api/auth/providers', '/api/setup']);

export default defineNuxtConfig({
  compatibilityDate: '2026-10-01',
  ssr: false,
  devtools: { enabled: false },
  modules: ['@nuxtjs/i18n', 'nuxt-auth-utils', catalogGate],
  nitro: {
    hooks: {
      'types:extend': (types) => {
        types.routes = Object.fromEntries(Object.entries(types.routes).filter(([route]) => TYPED_BFF_ROUTES.has(route)));
      },
    },
  },
  // The development server of the browser tests builds into a folder of its own (test/support/design-server.ts), so it never rewrites the `.nuxt/` that typecheck and the build use.
  ...(process.env.TASUKE_BUILD_DIR === undefined ? {} : { buildDir: process.env.TASUKE_BUILD_DIR }),
  // Fonts are self-hosted: Zen Kaku Gothic New for the interface, M PLUS Rounded 1c for titles, numbers and tape codes, Klee One for the planner date and the kanji of a seal (assets/css/fonts.css). Nothing is fetched from a font service at runtime.
  css: [
    '@fontsource/zen-kaku-gothic-new/latin-400.css',
    '@fontsource/zen-kaku-gothic-new/latin-500.css',
    '@fontsource/zen-kaku-gothic-new/latin-700.css',
    '@fontsource/m-plus-rounded-1c/latin-700.css',
    '@fontsource/m-plus-rounded-1c/latin-800.css',
    '~/assets/css/fonts.css',
    '~/assets/css/tokens.css',
    '~/assets/css/base.css',
    '~/assets/css/config.css',
    '~/assets/css/article-blocks.css',
    '~/assets/css/dashboard-grid.css',
  ],
  app: {
    head: {
      // ADR-0097 §6: the theme is on <html> before the first paint. `critical` keeps it ahead of the stylesheets; test/theme.spec.ts reads it in the delivered head.
      script: [{ innerHTML: themeHeadScript, tagPriority: 'critical' }],
      link: [
        { rel: 'icon', type: 'image/png', href: '/favicon.png' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
      ],
    },
  },
  devServer: { port: 3001 }, // 3000 is the API's default port
  typescript: { strict: true },

  // ADR-0103 §8: the two OAuth discovery documents of the MCP server, which the proxy sends here with everything that is not /v1; the panel forwards them to the
  // API (server/utils/oauth-discovery.ts). Registered here because a route file under `server/routes/.well-known/` is out of reach of the lint's TypeScript project.
  // The routes come from the same list the auth gate exempts (server/utils/oauth-discovery-paths.ts), so the two cannot drift apart.
  serverHandlers: [
    { route: OAUTH_DISCOVERY_PATHS.authorizationServer, handler: '~~/server/handlers/oauth-authorization-server.ts' },
    { route: OAUTH_DISCOVERY_PATHS.protectedResource, handler: '~~/server/handlers/oauth-protected-resource.ts' },
  ],

  runtimeConfig: {
    // Private (server only). Environment overrides use the NUXT_ prefix, for example NUXT_TASUKE_API_URL.
    /** Base URL of the Tasuke Desk API that the BFF calls. */
    tasukeApiUrl: 'http://localhost:3000',
    /** JSON `[{ name, label, ssoUrl }]` (bridge) or `[{ name, label, kind }]` (code flow through the API): the identity providers the login page offers (server/utils/agent-providers.ts). */
    agentProviders: '',
    /** Public origin of the panel (for example https://desk.example.com). Blank derives it from the request, which is right only without a reverse proxy. */
    panelOrigin: '',
    /**
     * S9, hosted installations: the base URL every organization's panel hangs from (https://desk.example.com serves acme at https://acme.desk.example.com). Blank is single mode.
     * Excludes `panelOrigin` (the panel refuses to start with both).
     */
    panelBaseUrl: '',
    /** How many proxies in front of the panel are trusted to append to X-Forwarded-For. 0 trusts none: the socket address is the end user's. */
    trustedProxyHops: 0,
    /**
     * The installed version, shown at the foot of the rail. Baked in at build time from TASUKE_VERSION (the image's build argument); `dev` for a local build. Private on purpose:
     * public runtimeConfig is serialized into every page, the login page's too, and the version is not for anyone who is not signed in. Signed-in agents read it from `/api/version`.
     */
    version: process.env.TASUKE_VERSION || 'dev',
    session: {
      // The panel session ends with the API session (AGENT_SESSION_MAX_SECONDS, 10 hours by default). NUXT_SESSION_PASSWORD (32+ characters) seals the cookie.
      maxAge: 36_000,
      cookie: { secure: production, sameSite: 'lax' },
    },
  },

  routeRules: {
    // HSTS (RFC 6797, one year): the load balancer adds no header. A browser ignores it on a plain http answer (§8.1), so `pnpm dev` on localhost is unaffected.
    '/**': { headers: { 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY', 'strict-transport-security': 'max-age=31536000' } },
    '/api/**': { headers: { 'cache-control': 'no-store' } },
    // ADR-0103 §2, §8: the consent of an MCP authorization and its one error page are never framed (clickjacking of «Permitir»), never cached and send no referrer
    // (their address carries the transaction's reference), and so are the BFF routes behind them.
    '/oauth/**': { headers: { 'content-security-policy': "frame-ancestors 'none'", 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } },
    '/api/oauth/**': { headers: { 'referrer-policy': 'no-referrer' } },
    // ADR-0108 §1: the page every link of a ticket to another site opens. Its address carries the destination, personal data: never cached, never sent on as a referrer
    // (to the destination or anywhere else) and never indexed. It is not public: the auth gate sends an anonymous visit to the sign-in like any other page.
    '/redirect': { headers: { 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-robots-tag': 'noindex' } },
  },

  i18n: {
    defaultLocale: 'es',
    strategy: 'no_prefix',
    locales: [
      { code: 'es', language: 'es-ES', name: 'Español', file: 'es.json' },
      { code: 'en', language: 'en-US', name: 'English', file: 'en.json' },
    ],
    detectBrowserLanguage: { useCookie: true, cookieKey: 'tasuke_locale', fallbackLocale: 'es' },
  },
});
