import { describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import type { QuickReplyOwner } from '../../utils/quick-replies';
import { quickReplyStore } from '../useQuickReplies';

const settle = async (): Promise<void> => {
  for (let i = 0; i < 4; i += 1) await Promise.resolve();
  await nextTick();
};
const values = { title: 'T', shortcut: null, usage: 'ANY' as const, topicIds: [], text: 'x' };
const item = { id: 'r1', title: 'T' };

function make(answer: (url: string, options?: { method: string }) => Promise<unknown> = (url, options) => Promise.resolve(options === undefined ? { items: [item] } : url.endsWith('/canned-responses') ? { id: 'r9' } : undefined)) {
  const api = vi.fn(answer);
  const notify = vi.fn();
  const productId = ref<string | undefined>('p1');
  const owner = ref<QuickReplyOwner | undefined>({ scope: 'PRODUCT' });
  const store = quickReplyStore(api, productId, owner, notify);
  return { api, notify, productId, owner, store };
}

describe('the quick replies of one owner, as a configuration page holds them', () => {
  it('reads the replies of the owner, archived ones included so the limit counts them', async () => {
    const { api, store } = make();
    await settle();
    expect(api).toHaveBeenCalledWith('/api/canned-responses/managed?productId=p1&scope=PRODUCT&includeArchived=true');
    expect(store.status.value).toBe('ready');
    expect(store.items.value).toEqual([item]);
  });

  it('reads again for another owner, and says nothing is there to read without one', async () => {
    const { api, owner, store } = make();
    await settle();
    owner.value = { scope: 'TEAM', teamId: 't1' };
    await settle();
    expect(api).toHaveBeenLastCalledWith('/api/canned-responses/managed?productId=p1&scope=TEAM&teamId=t1&includeArchived=true');
    owner.value = undefined;
    await settle();
    expect(store.status.value).toBe('idle');
    expect(store.items.value).toEqual([]);
  });

  it('keeps the code of a failed reading, for the page to say', async () => {
    const { store } = make(() => Promise.reject(Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } })));
    await settle();
    expect(store.status.value).toBe('error');
    expect(store.code.value).toBe('API_UNREACHABLE');
  });

  it('creates a reply of the owner, says it worked and reads the list again', async () => {
    const { api, notify, store } = make();
    await settle();
    expect(await store.actions.save(undefined, values)).toEqual({ ok: true, id: 'r9' });
    expect(api).toHaveBeenCalledWith('/api/canned-responses', { method: 'POST', body: { productId: 'p1', scope: 'PRODUCT', ...values } });
    expect(notify).toHaveBeenCalledWith('config.quickReplies.toast.created');
    expect(api.mock.calls.filter(([, options]) => options === undefined)).toHaveLength(2);
  });

  it.each([
    ['archive', 'config.quickReplies.toast.archived', '/api/canned-responses/r1/archive', 'POST'],
    ['restore', 'config.quickReplies.toast.restored', '/api/canned-responses/r1/restore', 'POST'],
    ['remove', 'config.quickReplies.toast.deleted', '/api/canned-responses/r1', 'DELETE'],
  ] as const)('%s a reply, says it and reads again', async (action, toast, url, method) => {
    const { api, notify, store } = make();
    await settle();
    expect(await store.actions[action]('r1')).toEqual({ ok: true });
    expect(api).toHaveBeenCalledWith(url, { method });
    expect(notify).toHaveBeenCalledWith(toast);
  });

  it('answers a refusal as it is, says nothing and keeps the list', async () => {
    const refusal = Object.assign(new Error('x'), { data: { data: { code: 'CANNED_RESPONSE_NOT_ARCHIVED' } } });
    const { notify, store } = make((_url, options) => (options === undefined ? Promise.resolve({ items: [item] }) : Promise.reject(refusal)));
    await settle();
    expect(await store.actions.remove('r1')).toEqual({ ok: false, code: 'CANNED_RESPONSE_NOT_ARCHIVED' });
    expect(notify).not.toHaveBeenCalled();
    expect(store.items.value).toEqual([item]);
  });
});
