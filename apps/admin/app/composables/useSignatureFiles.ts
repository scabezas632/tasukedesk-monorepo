import type { Ref } from 'vue';
import type { SignatureAttachment } from '@tasuke/sdk';
import { listSignatureFiles, removeSignatureFile, uploadSignatureFile } from '../utils/reply-settings';
import type { SignatureFileActions } from '../utils/reply-settings';
import { pushToast } from '../utils/toasts';

/**
 * The signature's own files of a product (ADR-0087 §5) on its reply settings page: read with the settings, read again after every change the API took, which a toast
 * says. A refusal goes back to the panel as it is, to be said there in words.
 */
export function useSignatureFiles(productId: Ref<string | undefined>) {
  const { t } = useI18n();
  const api = useApi();
  const { data, refresh } = useAsyncData(
    () => `signature-files-${productId.value ?? 'none'}`,
    async (): Promise<SignatureAttachment[]> => (productId.value === undefined ? [] : listSignatureFiles((url, options) => api(url, options as never), productId.value)),
    { watch: [productId], default: () => [] },
  );
  const call = (url: string, options?: { method: string; body?: unknown }): Promise<unknown> => api(url, options as never);
  const actions: SignatureFileActions = {
    upload: async (file) => {
      const product = productId.value;
      if (product === undefined) return { ok: false, code: 'UNKNOWN' };
      const outcome = await uploadSignatureFile(call, product, file);
      if (outcome.ok) await refresh();
      return outcome;
    },
    remove: async (fileId) => {
      const product = productId.value;
      if (product === undefined) return { ok: false, code: 'UNKNOWN' };
      const outcome = await removeSignatureFile(call, product, fileId);
      if (outcome.ok) {
        pushToast({ kind: 'success', message: t('config.replies.files.removed') });
        await refresh();
      }
      return outcome;
    },
  };
  return { files: data, actions };
}
