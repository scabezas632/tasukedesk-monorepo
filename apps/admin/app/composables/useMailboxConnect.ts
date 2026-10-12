import type { MailboxAuthorization } from '@tasuke/sdk';
import { connectReturnPath } from '../utils/mailboxes';
import { problemCode } from '../utils/problem';

/**
 * Starts connecting a mailbox (ADR-0048 §2): asks the API where Google's consent is, remembers this screen for the way back (`/mailboxes/callback`) and sends the browser there. Resolves
 * with the code of a refusal; on success the browser leaves the panel.
 */
export function useMailboxConnect(): (mailboxId: string) => Promise<string | undefined> {
  const api = useApi();
  const route = useRoute();
  return async (mailboxId: string) => {
    let answer: MailboxAuthorization;
    try {
      answer = await api<MailboxAuthorization>(`/api/mailboxes/${encodeURIComponent(mailboxId)}/connection`, { method: 'POST' });
    } catch (error) {
      return problemCode(error);
    }
    connectReturnPath(window.sessionStorage, route.fullPath);
    await navigateTo(answer.authorizationUrl, { external: true });
    return undefined;
  };
}
