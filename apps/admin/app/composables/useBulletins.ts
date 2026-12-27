import { computed, ref, shallowRef } from 'vue';
import type { Ref } from 'vue';
import type {
  Bulletin,
  BulletinBoard,
  BulletinCompany,
  ChangeBulletinRequest,
  CorrectBulletinUpdateRequest,
  CreateBulletinRequest,
  DescribeBulletinRequest,
  JoinDraftsRequest,
  PostBulletinUpdateRequest,
  SaveBulletinDraftRequest,
  ServiceCatalog,
} from '@tasuke/sdk';
import { problemCode } from '../utils/problem';
import { pushToast } from '../utils/toasts';

/** Everything the screens of the bulletins change (ADR-0173 §2). Every change but the first names the version it read, and so does not a component ignored, which changes nothing of what a bulletin says. */
export type BulletinAction =
  | { readonly kind: 'create'; readonly body: CreateBulletinRequest }
  | { readonly kind: 'draft'; readonly id: string; readonly body: SaveBulletinDraftRequest }
  | { readonly kind: 'discard'; readonly id: string; readonly body: ChangeBulletinRequest }
  | { readonly kind: 'publish'; readonly id: string; readonly body: ChangeBulletinRequest }
  | { readonly kind: 'change'; readonly id: string; readonly body: DescribeBulletinRequest }
  | { readonly kind: 'post'; readonly id: string; readonly body: PostBulletinUpdateRequest }
  | { readonly kind: 'correct'; readonly id: string; readonly updateId: string; readonly body: CorrectBulletinUpdateRequest }
  | { readonly kind: 'ignore'; readonly id: string; readonly componentId: string }
  | { readonly kind: 'join'; readonly id: string; readonly body: JoinDraftsRequest };

export type BulletinOutcome = { readonly ok: true; readonly id?: string; readonly version?: number } | { readonly ok: false; readonly code: string };
export type SubmitBulletin = (action: BulletinAction) => Promise<BulletinOutcome>;

type Api = <T>(url: string, options?: { method: 'POST' | 'PUT'; body?: Record<string, unknown> }) => Promise<T>;

const TOASTS: Readonly<Record<BulletinAction['kind'], string>> = { create: 'saved', draft: 'saved', discard: 'discarded', publish: 'published', change: 'changed', post: 'updated', correct: 'corrected', ignore: 'ignored', join: 'joined' };

function requestOf(action: BulletinAction): { url: string; method: 'POST' | 'PUT' } {
  if (action.kind === 'create') return { url: '/api/bulletins', method: 'POST' };
  const base = `/api/bulletins/${encodeURIComponent(action.id)}`;
  switch (action.kind) {
    case 'draft':
      return { url: `${base}/draft`, method: 'PUT' };
    case 'discard':
      return { url: `${base}/discard`, method: 'POST' };
    case 'publish':
      return { url: `${base}/publish`, method: 'POST' };
    case 'change':
      return { url: base, method: 'PUT' };
    case 'post':
      return { url: `${base}/updates`, method: 'POST' };
    case 'correct':
      return { url: `${base}/updates/${encodeURIComponent(action.updateId)}`, method: 'PUT' };
    case 'ignore':
      return { url: `${base}/ignored-components/${encodeURIComponent(action.componentId)}`, method: 'PUT' };
    case 'join':
      return { url: `${base}/joined-drafts`, method: 'POST' };
  }
}

/** One change, once. A refusal is answered by its code and nothing is ever sent again by itself. */
export async function sendBulletin(api: Api, action: BulletinAction, t: (key: string) => string): Promise<BulletinOutcome> {
  const { url, method } = requestOf(action);
  try {
    const answer = await api<{ id?: string; version?: number } | null | undefined>(url, { method, ...('body' in action ? { body: action.body as unknown as Record<string, unknown> } : {}) });
    pushToast({ kind: 'success', message: t(`shirase.bulletins.toast.${TOASTS[action.kind]}`) });
    return { ok: true, ...(answer ?? {}) };
  } catch (failure) {
    return { ok: false, code: problemCode(failure) };
  }
}

export interface Kept<T> {
  readonly data: Ref<T | undefined>;
  readonly error: Ref<unknown>;
  readonly refresh: () => Promise<void>;
}

/**
 * What a screen reads and reads again: a failed reading keeps what was on screen, and only the answer to the last reading asked counts. One that another overtook ends with it, so who
 * waited for it finds on screen something no older than what it asked for.
 */
export function useKept<T>(read: () => Promise<T>): Kept<T> {
  const data = shallowRef<T>();
  const error = ref<unknown>();
  let asked = 0;
  let last: Promise<void> = Promise.resolve();
  async function ask(mine: number): Promise<void> {
    let show: () => void;
    try {
      const answer = await read();
      show = () => {
        data.value = answer;
        error.value = undefined;
      };
    } catch (failure) {
      show = () => {
        error.value = failure;
      };
    }
    if (mine !== asked) return last;
    show();
  }
  const refresh = (): Promise<void> => {
    last = ask(++asked);
    return last;
  };
  void refresh();
  return { data, error, refresh };
}

/**
 * How a page stands over what it reads: ready once all of it, and who is asking, were read; until then a failure is the page's. A later one leaves the page there, which may hold a dialog or
 * typed text, and `stale` says that what is on screen is old.
 */
export function useKeptPage(...kept: ReadonlyArray<{ readonly data: Ref<unknown>; readonly error: Ref<unknown>; readonly refresh: () => Promise<unknown> }>) {
  const { me, agent } = useWorkspace();
  const read = computed(() => agent.value !== undefined && kept.every(({ data }) => (data.value ?? undefined) !== undefined));
  const failed = computed(() => kept.map(({ error }) => error.value ?? undefined).find((error) => error !== undefined));
  const failure = computed(() => (read.value ? undefined : (failed.value ?? me.error.value ?? undefined)));
  return {
    state: computed(() => (read.value ? 'ready' : failure.value === undefined ? 'loading' : 'error')),
    code: computed(() => (failure.value === undefined ? undefined : problemCode(failure.value))),
    stale: computed(() => read.value && failed.value !== undefined),
    retry: (): Promise<unknown> => Promise.all([me.refresh(), ...kept.map(({ refresh }) => refresh())]),
  };
}

/** The catalog of the organization, which the bulletins name their components from and which says where each is seen. */
export function useBulletinCatalog(): Kept<ServiceCatalog> {
  const api = useApi();
  return useKept(() => api<ServiceCatalog>('/api/service-components'));
}

export function useBulletinBoard(): Kept<BulletinBoard> {
  const api = useApi();
  return useKept(() => api<BulletinBoard>('/api/bulletins'));
}

/** The companies a bulletin may be for, by name only: read when somebody goes to choose among them. */
export function useBulletinCompanies(): Kept<BulletinCompany[]> {
  const api = useApi();
  return useKept(async () => (await api<{ items: BulletinCompany[] }>('/api/bulletins/companies')).items);
}

/** One bulletin and the way to change it: what is on screen is read again after every change, and after one somebody else got to first. */
export function useBulletin(id: () => string | undefined) {
  const api = useApi();
  const { t } = useI18n();
  /** A new one has no id of its own until it is created; from then on it is read like any other. */
  let created: string | undefined;
  const kept = useKept<Bulletin | undefined>(async () => {
    const current = id() ?? created;
    return current === undefined ? undefined : api<Bulletin>(`/api/bulletins/${encodeURIComponent(current)}`);
  });
  const submit: SubmitBulletin = async (action) => {
    const outcome = await sendBulletin(api, action, t);
    if (action.kind === 'create' && outcome.ok) created = outcome.id;
    // A discarded one is left behind; one that was not is read as any other that was refused.
    if (outcome.ok ? action.kind !== 'discard' : outcome.code !== 'UNKNOWN') await kept.refresh();
    return outcome;
  };
  return { ...kept, submit };
}
