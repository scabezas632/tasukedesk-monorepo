import { TasukeApiError } from '@tasuke/sdk';
import { z } from 'zod';
import { INVITATION_VALUE, PROVIDER_SLUG } from '../../shared/utils/agent-invitation-bounds';
import { isCodeFlow } from '../utils/agent-providers';
import { invitationStartFailure, invitationStartFailureLog } from '../utils/agent-invitation';
import { authorizationState, oidcCallbackUrl } from '../utils/login-flow';
import { signInProviders } from '../utils/login-providers';
import { oidcStateSession } from '../utils/oidc-state';
import { parseShape } from '../utils/validate';

/** The value is base64url of at least 256 bits (ADR-0069 §3), as the API bounds it; the provider is a slug of the sign-in providers. */
const body = z.strictObject({ invitation: z.string().regex(INVITATION_VALUE), provider: z.string().regex(PROVIDER_SLUG) });

/**
 * ADR-0069 §6: the invitation page posts the value it read from the fragment of its link and the provider the link names. The API checks the invitation and opens the attempt
 * (a refused one is the generic 401, said here as `INVITATION_INVALID`); the panel keeps its `state` in the same sealed cookie as any code-flow sign-in and answers where to send
 * the browser. The return is the usual callback, where the API links the identity to the agent. Only a code-flow provider the login page offers may start. Anonymous by
 * design (the person has no account yet), and a mutating route, so the Origin check and the custom header apply. The value is never logged.
 */
export default defineEventHandler(async (event) => {
  const { invitation, provider: name } = parseShape(body, await readBody(event));
  const provider = (await signInProviders(event)).filter(isCodeFlow).find((candidate) => candidate.name === name);
  if (provider === undefined) throw createError({ statusCode: 404, data: { code: 'UNKNOWN_PROVIDER' } });
  try {
    const { authorizationUrl } = await sessionClient().authStartOidc(
      { provider: provider.name, redirectUri: oidcCallbackUrl(panelOrigin(event)), invitation, ...signInTenant(event) },
      forwardedFor(clientAddressOf(event)),
    );
    const state = authorizationState(authorizationUrl);
    if (state === undefined) throw new TasukeApiError({ status: 502, code: 'UNKNOWN' });
    // An invitation lands on the root, whatever an abandoned sign-in sealed. T4: it seals that it is one, and for which provider, so an account already linked to another agent
    // comes back to this page; the value itself is never sealed (ADR-0069 §6).
    await (await oidcStateSession(event)).update({ state, returnTo: undefined, provider: provider.name, invitation: true, link: undefined });
    return { location: authorizationUrl };
  } catch (error) {
    console.warn(invitationStartFailureLog(error));
    return invitationStartFailure(event, error);
  }
});
