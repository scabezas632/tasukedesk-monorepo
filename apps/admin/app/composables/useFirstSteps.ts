import { computed } from 'vue';
import type { FirstSteps } from '@tasuke/sdk';

/**
 * SP-13d: the «Primeros pasos» of a self-hosted installation, for its organization administrator only (nothing is asked of the API for anyone else: it would refuse anyway).
 * One fetch shared by its page and the layout's card (by its key), so acting on the page updates the card.
 */
export function useFirstSteps() {
  const api = useApi();
  const { agent, selfHosted } = useWorkspace();
  const entitled = computed(() => agent.value?.platformAdmin === true && selfHosted.value);
  const steps = useAsyncData('first-steps', () => (entitled.value ? api<FirstSteps>('/api/installation/first-steps') : Promise.resolve(null)), { watch: [entitled] });
  return { entitled, steps };
}
