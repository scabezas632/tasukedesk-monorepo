import { TasukeApiError } from '@tasuke/sdk';
import { z } from 'zod';
import { authorizationState, oidcCallbackUrl } from '../utils/login-flow';
import { oidcStateSession } from '../utils/oidc-state';
import { refuseOnHostedPanel, setupFailure, setupProviders } from '../utils/installation-setup';
import { parseShape } from '../utils/validate';

const body = z.strictObject({ code: z.string().trim().min(1).max(128), provider: z.string().min(1).max(64) });

/**
 * ADR-0052 §4: «Configurar Tasuke» starts a sign-in of the code flow that carries the setup code. The API checks the code (a wrong one is the generic 401, said here as
 * `SETUP_CODE_INVALID`) and opens the attempt; the panel keeps its `state` in the same sealed cookie as any code-flow sign-in and answers where to send the browser (the SPA
 * navigates there). The return is the usual callback: the API makes the person the administrator. A mutating route, so the Origin check and the custom header apply.
 * The code is never logged.
 */
export default defineEventHandler(async (event) => {
  refuseOnHostedPanel(event);
  const { code, provider: name } = parseShape(body, await readBody(event));
  const provider = (await setupProviders(event)).find((candidate) => candidate.name === name);
  if (provider === undefined) throw createError({ statusCode: 404, data: { code: 'UNKNOWN_PROVIDER' } });
  try {
    const { authorizationUrl } = await sessionClient().authStartOidc({ provider: provider.name, redirectUri: oidcCallbackUrl(panelOrigin(event)), setupCode: code }, forwardedFor(clientAddressOf(event)));
    const state = authorizationState(authorizationUrl);
    if (state === undefined) throw new TasukeApiError({ status: 502, code: 'UNKNOWN' });
    await (await oidcStateSession(event)).update({ state, link: undefined });
    return { location: authorizationUrl };
  } catch (error) {
    console.warn(`setup_claim_start_failed status=${error instanceof TasukeApiError ? String(error.status) : 'none'}`);
    return setupFailure(event, error);
  }
});
