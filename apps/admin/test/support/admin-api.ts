import { createClient } from '@tasuke/sdk';
import type { TasukeClient } from '@tasuke/sdk';
import { agent, urls } from './ports';
import { providerToken } from './provider-token';

/** The API as the initial platform admin (seeded by BOOTSTRAP_ADMIN_*), to arrange what a browser test needs: other agents, their identities, their deactivation. */
export async function platformAdminClient(): Promise<TasukeClient> {
  const anonymous = createClient({ baseUrl: urls.api, auth: { type: 'none' } });
  const { accessToken } = await anonymous.authExchange({ subjectToken: await providerToken(agent.subject, agent.email) });
  return createClient({ baseUrl: urls.api, auth: { type: 'bearer', getToken: () => accessToken } });
}
