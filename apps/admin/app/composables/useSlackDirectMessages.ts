import { ref } from 'vue';
import type { SlackDirectMessagesAvailability } from '@tasuke/sdk';

/**
 * ADR-0140 §3, §5: whether Slack direct messages can reach this agent (`GET /api/me/slack-direct-messages`): `AVAILABLE`, `ORGANIZATION_OFF` or `NO_SLACK_USER`. Nothing is known until
 * `load` is called; a read that fails (Slack cannot be reached) is `failed`, never a guess, and a later read recovers.
 */
export function useSlackDirectMessages() {
  const api = useApi();
  const status = ref<SlackDirectMessagesAvailability['status'] | undefined>();
  const failed = ref(false);

  async function load(): Promise<void> {
    try {
      status.value = (await api<SlackDirectMessagesAvailability>('/api/me/slack-direct-messages')).status;
      failed.value = false;
    } catch {
      status.value = undefined;
      failed.value = true;
    }
  }

  return { status, failed, load };
}
