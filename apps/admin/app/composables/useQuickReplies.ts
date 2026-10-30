import { ref, watch } from 'vue';
import type { Ref } from 'vue';
import type { CannedResponse, CannedResponseAttachment, CannedResponseHistory } from '@tasuke/sdk';
import { problemCode } from '../utils/problem';
import { archiveQuickReply, createQuickReply, deleteQuickReply, managedUrl, removeQuickReplyFile, restoreQuickReply, updateQuickReply, uploadQuickReplyFile } from '../utils/quick-replies';
import type { QuickReplyOutcome, QuickReplyOwner, QuickReplyValues } from '../utils/quick-replies';
import { pushToast } from '../utils/toasts';

/** What a configuration page of quick replies can do; each answers its outcome (a refusal is an answer, never a rejection). */
export interface QuickReplyActions {
  /** Creates a reply of the page's owner (`id` undefined) or changes one. */
  readonly save: (id: string | undefined, values: QuickReplyValues) => Promise<QuickReplyOutcome<{ readonly id?: string }>>;
  readonly archive: (id: string) => Promise<QuickReplyOutcome>;
  readonly restore: (id: string) => Promise<QuickReplyOutcome>;
  readonly remove: (id: string) => Promise<QuickReplyOutcome>;
  /** One more file of a saved reply: the file the API kept, for the editor to put in the text (ADR-0087 §6). */
  readonly upload: (id: string, file: File) => Promise<QuickReplyOutcome<{ readonly attachment: CannedResponseAttachment }>>;
  readonly removeFile: (id: string, fileId: string) => Promise<QuickReplyOutcome>;
  /** ADR-0080 §10: who changed a product or team reply and when. */
  readonly history: (id: string) => Promise<CannedResponseHistory>;
}

type Api = (url: string, options?: { method: string; body?: unknown }) => Promise<unknown>;

/**
 * The quick replies of one owner (the product, a team, the agent) on its configuration page: read with the archived ones (the limit of the owner counts them, ADR-0080 §6),
 * read again for another owner or product and after every change the API took, which `notify` says with a message of the catalog. A refusal goes back to the caller as it is.
 */
export function quickReplyStore(api: Api, productId: Ref<string | undefined>, owner: Ref<QuickReplyOwner | undefined>, notify: (key: string) => void) {
  const items = ref<CannedResponse[]>([]);
  const status = ref<'idle' | 'loading' | 'ready' | 'error'>('idle');
  const code = ref<string>();
  let generation = 0;

  async function refresh(): Promise<void> {
    const product = productId.value;
    const current = owner.value;
    const mine = ++generation;
    if (product === undefined || current === undefined) {
      items.value = [];
      status.value = 'idle';
      return;
    }
    if (status.value !== 'ready') status.value = 'loading';
    try {
      const list = (await api(managedUrl(product, current, true))) as { items: CannedResponse[] };
      if (mine !== generation) return;
      items.value = list.items;
      status.value = 'ready';
      code.value = undefined;
    } catch (error) {
      if (mine !== generation) return;
      code.value = problemCode(error);
      status.value = 'error';
    }
  }
  watch([productId, owner], () => void refresh(), { immediate: true, deep: true });

  /** Says the change and reads the list again when the API took it; the list on screen catches up on the next reading if this one fails. */
  async function after<T extends object>(outcome: QuickReplyOutcome<T>, toast: string): Promise<QuickReplyOutcome<T>> {
    if (!outcome.ok) return outcome;
    notify(toast);
    await refresh();
    return outcome;
  }

  const actions: QuickReplyActions = {
    save: async (id, values) => {
      if (id !== undefined) return after(await updateQuickReply(api as never, id, values), 'config.quickReplies.toast.updated');
      const product = productId.value;
      const current = owner.value;
      if (product === undefined || current === undefined) return { ok: false, code: 'UNKNOWN' };
      return after(await createQuickReply(api as never, product, current, values), 'config.quickReplies.toast.created');
    },
    archive: async (id) => after(await archiveQuickReply(api as never, id), 'config.quickReplies.toast.archived'),
    restore: async (id) => after(await restoreQuickReply(api as never, id), 'config.quickReplies.toast.restored'),
    remove: async (id) => after(await deleteQuickReply(api as never, id), 'config.quickReplies.toast.deleted'),
    upload: async (id, file) => after(await uploadQuickReplyFile(api as never, id, file), 'config.quickReplies.toast.fileAdded'),
    removeFile: async (id, fileId) => after(await removeQuickReplyFile(api as never, id, fileId), 'config.quickReplies.toast.fileRemoved'),
    history: async (id) => (await api(`/api/canned-responses/${encodeURIComponent(id)}/history`)) as CannedResponseHistory,
  };

  return { items, status, code, refresh, actions };
}

/** `quickReplyStore` with the panel's BFF and its toasts. */
export function useQuickReplies(productId: Ref<string | undefined>, owner: Ref<QuickReplyOwner | undefined>) {
  const { t } = useI18n();
  const api = useApi();
  return quickReplyStore((url, options) => (options === undefined ? api(url) : api(url, options as never)), productId, owner, (key) => pushToast({ kind: 'success', message: t(key) }));
}
