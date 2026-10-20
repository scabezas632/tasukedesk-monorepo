import { computed, watch } from 'vue';
import type { Ref } from 'vue';
import type { FirstSteps } from '@tasuke/sdk';
import { pendingSteps } from '../utils/installation';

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

/**
 * The steps are done on other screens (products, mailboxes, agents...), and the layout's card keeps its data while the agent moves around: it reads the steps again on each move to
 * another screen while some are left, so its count follows what was just done instead of waiting for a reload. Nothing is asked once they are done or put away, or for anyone else.
 */
export function refreshFirstStepsOnNavigation(path: Ref<string>, steps: { readonly data: Ref<FirstSteps | null | undefined>; readonly refresh: () => Promise<unknown> }): void {
  watch(path, () => {
    const current = steps.data.value;
    if (current === null || current === undefined || current.dismissed || pendingSteps(current) === 0) return;
    void steps.refresh();
  });
}
