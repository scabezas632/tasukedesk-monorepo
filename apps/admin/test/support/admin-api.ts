import { createClient } from '@tasuke/sdk';
import type { TasukeClient } from '@tasuke/sdk';
import { agent, urls } from './ports';
import { providerToken } from './provider-token';

/** The access token of the initial platform admin, kept by the worker that asked for it until a minute before it expires: every test of a worker uses it, and a token per call would spend the budget of the identity (30 a minute). */
let session: { readonly accessToken: string; readonly expiresAt: number } | undefined;

/** The API as the initial platform admin (seeded by BOOTSTRAP_ADMIN_*), to arrange what a browser test needs: other agents, their identities, their deactivation. */
export async function platformAdminClient(): Promise<TasukeClient> {
  if (session === undefined || session.expiresAt - Date.now() < 60_000) {
    const anonymous = createClient({ baseUrl: urls.api, auth: { type: 'none' } });
    const { accessToken, expiresIn } = await anonymous.authExchange({ subjectToken: await providerToken(agent.subject, agent.email) });
    session = { accessToken, expiresAt: Date.now() + expiresIn * 1000 };
  }
  const { accessToken } = session;
  return createClient({ baseUrl: urls.api, auth: { type: 'bearer', getToken: () => accessToken } });
}
