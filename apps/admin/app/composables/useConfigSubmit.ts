import { runConfigAction } from '../utils/config-actions';
import type { ConfigAction } from '../utils/config-actions';

/**
 * `submit` for the dialogs of a screen: it sends one action through the BFF, says it worked with a toast and reads again what the screen shows (`refresh`). A refusal comes back as its
 * code for the dialog to say in words.
 */
export function useConfigSubmit(refresh: () => Promise<unknown>) {
  const { t } = useI18n();
  const api = useApi();
  return (action: ConfigAction) =>
    runConfigAction(action, {
      api: (url, request) => api(url, request as never),
      refresh,
      notify: (key) => pushToast({ kind: 'success', message: t(key) }),
    });
}
