/** Ports of the browser test stack. Different from the development ones (API 3000, panel 3001, dev-idp 4010) so both can run at once. */
export const ports = {
  api: Number(process.env.E2E_API_PORT ?? 3100),
  admin: Number(process.env.E2E_ADMIN_PORT ?? 3101),
  idp: Number(process.env.E2E_IDP_PORT ?? 4110),
  /** The development servers that serve the component catalog (`/_design` exists only in development): one for the checks, one for the screenshots, so two specs never start the same port. */
  design: Number(process.env.E2E_DESIGN_PORT ?? 3102),
  designShots: Number(process.env.E2E_DESIGN_PORT ?? 3102) + 1,
  /** A fake of Google's OAuth and Gmail endpoints (the API's `fake-google` script): the mailbox of the stack (ADR-0048), no real Google call. */
  google: Number(process.env.E2E_FAKE_GOOGLE_PORT ?? 3109),
  /** A fake of S3 (test code of the API): where the stack keeps the videos of the articles (ADR-0170 §1). */
  s3: Number(process.env.E2E_FAKE_S3_PORT ?? 3108),
  /** The proxy, with its certificate, before the portal of an academy (`portal-site.ts`). */
  portal: Number(process.env.E2E_PORTAL_PORT ?? 3107),
};

const setupBase = Number(process.env.E2E_SETUP_PORT ?? 3110);
/** The second stack, of the setup spec (`setup-stack.ts`), up at the same time as the shared one: `E2E_SETUP_PORT` (API), +1 (panel), +2 (provider). */
export const setupPorts = { api: setupBase, admin: setupBase + 1, idp: setupBase + 2 };

/** `localhost` for the panel and `127.0.0.1` for the provider: two different sites, as in production, so the cross-site form POST of the handoff is really exercised. */
export const urls = {
  admin: `http://localhost:${ports.admin}`,
  api: `http://127.0.0.1:${ports.api}`,
  /** The domain of the installation for its status pages (ADR-0173 §8): the same API, by a name that nothing else of the stack calls it by. */
  status: `http://localhost:${ports.api}`,
  /** The domain of the installation for a portal of the academy (ADR-0176 §2), which only the browser of its test finds (`portal-site.ts`). */
  portal: 'https://academia.example.test',
  idp: `http://127.0.0.1:${ports.idp}`,
  design: `http://localhost:${ports.design}`,
  designShots: `http://localhost:${ports.designShots}`,
  google: `http://127.0.0.1:${ports.google}`,
  s3: `http://127.0.0.1:${ports.s3}`,
};

/** The OAuth client the API has at the fake of Google, and the support mailbox the tests connect (ADR-0048). */
export const gmail = { clientId: 'tasuke-e2e', clientSecret: 'e2e-google-secret' } as const;

/** The agent the API seeds from BOOTSTRAP_ADMIN_* and the identity the test types into the provider's page. */
export const agent = { provider: 'dev-idp', subject: 'e2e-admin', displayName: 'Ada Playwright', email: 'ada@example.test' } as const;

/**
 * The provider of the code flow in the stack (ADR-0046 §3): the development provider's OpenID Connect side (issuer `<idp>/oidc`), configured in the API as an `OIDC` entry of
 * `AGENT_IDENTITY_PROVIDERS` and offered on the login page by `NUXT_AGENT_PROVIDERS`. Its JIT admits verified addresses of `jitDomain` (ADR-0046 §13): they enter as agents without roles.
 */
export const oidcProvider = { name: 'dev-oidc', label: 'Dev OIDC', clientId: 'tasuke-e2e', jitDomain: 'jit.example.test' } as const;
