import { ref } from 'vue';
import type { ConfigAction, ConfigOutcome } from '../utils/config-actions';
import { problemCode } from '../utils/problem';

export type SubmitAction = (action: ConfigAction) => Promise<ConfigOutcome>;

/**
 * The state of one dialog that sends a configuration action: whether the request is on its way (so it is not sent twice), and the code of the last refusal (so the dialog says why and stays
 * open with what was typed). `run` answers whether it worked, so the caller can close the dialog; it never rejects. It imports nothing from Nuxt, so a component using it mounts in a plain test.
 *
 * `reset` is for a dialog that opens: an answer still on its way was asked for by the one that was there before, so it neither closes, holds nor blames this one.
 */
export function useDialogAction(submit: SubmitAction) {
  const busy = ref(false);
  const error = ref<string>();
  /** The fixed reason of the last refusal, when the API named one. */
  const reason = ref<string>();
  /** ADR-0118: the input a refused custom field names, and the field that depends on one that cannot be archived. */
  const field = ref<string>();
  const dependentFieldId = ref<string>();
  /** ADR-0120 §7: the products where a field of the organization is still in use. */
  const productIds = ref<readonly string[]>();
  const forget = (): void => {
    error.value = undefined;
    reason.value = undefined;
    field.value = undefined;
    dependentFieldId.value = undefined;
    productIds.value = undefined;
  };

  let opened = 0;

  async function run(action: ConfigAction): Promise<boolean> {
    if (busy.value) return false;
    const mine = opened;
    busy.value = true;
    forget();
    try {
      const outcome = await submit(action);
      if (mine !== opened) return false;
      if (!outcome.ok) {
        error.value = outcome.code;
        reason.value = outcome.reason;
        field.value = outcome.field;
        dependentFieldId.value = outcome.dependentFieldId;
        productIds.value = outcome.productIds;
      }
      return outcome.ok;
    } catch (failure) {
      // A submit answers a refusal as a value; one that rejects is a fault the dialog cannot name (or a problem with a code): it says that, stays usable and never throws into its handler.
      if (mine === opened) error.value = problemCode(failure);
      return false;
    } finally {
      if (mine === opened) busy.value = false;
    }
  }
  function reset(): void {
    opened += 1;
    busy.value = false;
    forget();
  }

  return {
    busy,
    error,
    reason,
    field,
    dependentFieldId,
    productIds,
    run,
    reset,
  };
}
