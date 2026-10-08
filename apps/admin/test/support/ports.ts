/** Ports of the browser test stack. Different from the development ones (API 3000, panel 3001, dev-idp 4010) so both can run at once. */
export const ports = {
  api: Number(process.env.E2E_API_PORT ?? 3100),
  admin: Number(process.env.E2E_ADMIN_PORT ?? 3101),
  idp: Number(process.env.E2E_IDP_PORT ?? 4110),
};

/** `localhost` for the panel and `127.0.0.1` for the provider: two different sites, as in production, so the cross-site form POST of the handoff is really exercised. */
export const urls = {
  admin: `http://localhost:${ports.admin}`,
  api: `http://127.0.0.1:${ports.api}`,
  idp: `http://127.0.0.1:${ports.idp}`,
};

/** The agent the API seeds from BOOTSTRAP_ADMIN_* and the identity the test types into the provider's page. */
export const agent = { provider: 'dev-idp', subject: 'e2e-admin', displayName: 'Ada Playwright', email: 'ada@example.test' } as const;
