import { ref } from 'vue';
import type { ConfigAction, ConfigOutcome } from '../utils/config-actions';

export type SubmitAction = (action: ConfigAction) => Promise<ConfigOutcome>;

/**
 * The state of one dialog that sends a configuration action: whether the request is on its way (so it is not sent twice), and the code of the last refusal (so the dialog says why and stays
 * open with what was typed). `run` answers whether it worked, so the caller can close the dialog. It imports nothing from Nuxt, so a component using it mounts in a plain test.
 */
export function useDialogAction(submit: SubmitAction) {
  const busy = ref(false);
  const error = ref<string>();

  async function run(action: ConfigAction): Promise<boolean> {
    if (busy.value) return false;
    busy.value = true;
    error.value = undefined;
    try {
      const outcome = await submit(action);
      if (!outcome.ok) error.value = outcome.code;
      return outcome.ok;
    } finally {
      busy.value = false;
    }
  }

  return { busy, error, run, reset: (): void => void (error.value = undefined) };
}
