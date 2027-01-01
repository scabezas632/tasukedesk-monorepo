import { computed, watch } from 'vue';
import type { DisclosurePreview, ErasurePreview, PersonalDataRequest } from '@tasuke/sdk';
import { hasDisclosure, hasPreview, privacyRequestOf } from '../utils/privacy-requests';
import type { PrivacyAction, PrivacyOutcome, SubmitPrivacy } from '../utils/privacy-requests';
import { problemCode, problemMessageKey } from '../utils/problem';
import { pushToast } from '../utils/toasts';
import { useKept } from './useBulletins';

/** A box that is ticked says it by itself: these are not announced. */
const SILENT: ReadonlySet<PrivacyAction['kind']> = new Set(['mark', 'eraseText', 'leaveText']);

/**
 * ADR-0191: one request and, while its erasure did not start, what it would take; while one for a file is open, what the file would tell (`null` when there is nothing to read).
 * Nothing is asked for who may not attend it.
 * The changes go one after the other: each one changes the same request, and two boxes ticked in a row must not race.
 */
export function usePrivacyRequest(id: string, allowed: () => boolean) {
  const api = useApi();
  const i18n = useI18n();
  const base = `/api/privacy/requests/${encodeURIComponent(id)}`;
  const request = useKept<PersonalDataRequest | null>(() => (allowed() ? api<PersonalDataRequest>(base) : Promise.resolve(null)));
  const previewable = computed(() => request.data.value != null && hasPreview(request.data.value));
  const preview = useKept<ErasurePreview | null>(() => (previewable.value ? api<ErasurePreview>(`${base}/erasure`) : Promise.resolve(null)));
  watch(allowed, () => void request.refresh());
  watch(previewable, () => void preview.refresh());
  const disclosable = computed(() => request.data.value != null && hasDisclosure(request.data.value));
  const disclosure = useKept<DisclosurePreview | null>(() => (disclosable.value ? api<DisclosurePreview>(`${base}/disclosure`) : Promise.resolve(null)));
  watch(disclosable, () => void disclosure.refresh());

  /** A refusal is read again too: it often says that somebody else changed the request, or that a ticket was opened. */
  async function send(action: PrivacyAction): Promise<PrivacyOutcome> {
    const { url, ...options } = privacyRequestOf(id, action);
    let outcome: PrivacyOutcome = { ok: true };
    try {
      await api(url, options);
    } catch (failure) {
      outcome = { ok: false, code: problemCode(failure) };
    }
    await request.refresh();
    await Promise.all([preview.refresh(), disclosure.refresh()]);
    if (outcome.ok && !SILENT.has(action.kind)) pushToast({ kind: 'success', message: i18n.t(`privacy.toast.${action.kind}`) });
    return outcome;
  }
  let last: Promise<unknown> = Promise.resolve();
  const submit: SubmitPrivacy = (action) => {
    const turn = last.then(() => send(action));
    last = turn;
    return turn;
  };
  /** What is asked for with one press, without a dialog to say why it was refused. */
  const act: SubmitPrivacy = async (action) => {
    const outcome = await submit(action);
    if (!outcome.ok) pushToast({ kind: 'error', message: i18n.t(problemMessageKey(outcome.code, (key) => i18n.te(key))) });
    return outcome;
  };
  return { request, preview, disclosure, submit, act };
}
