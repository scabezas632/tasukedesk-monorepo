import type { LinearAuthorization } from '@tasuke/sdk';
import { rememberLinearReturn, sessionPathStore } from '../utils/linear';
import { problemCode } from '../utils/problem';

/**
 * Starts connecting (or authorizing again) the organization's Linear workspace (ADR-0124 §1): asks the API where Linear's consent is, remembers this screen for the way back
 * (`/integrations/linear/callback`) and sends the browser there. Resolves with the code of a refusal; on success the browser leaves the panel.
 */
export function useLinearConnect(): () => Promise<string | undefined> {
  const api = useApi();
  const route = useRoute();
  return async () => {
    let answer: LinearAuthorization;
    try {
      answer = await api<LinearAuthorization>('/api/integrations/linear/connection-attempts', { method: 'POST' });
    } catch (error) {
      return problemCode(error);
    }
    rememberLinearReturn(sessionPathStore(), route.fullPath); // blocked storage is caught inside: the way back is then the organization page
    await navigateTo(answer.authorizationUrl, { external: true });
    return undefined;
  };
}
