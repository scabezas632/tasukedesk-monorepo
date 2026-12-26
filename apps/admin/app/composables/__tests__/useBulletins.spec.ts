import { flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { toasts } from '../../utils/toasts';
import { sendBulletin, useBulletin, useKept } from '../useBulletins';

const api = vi.fn<(url: string, options?: object) => Promise<unknown>>();
beforeEach(() => {
  api.mockReset().mockResolvedValue({ version: 2, id: 'b1' });
  toasts.value = [];
});
const t = (key: string) => key;

describe('a change of a bulletin', () => {
  it.each([
    [{ kind: 'create', body: { title: 'x' } }, '/api/bulletins', 'POST'],
    [{ kind: 'draft', id: 'b1', body: { expectedVersion: 1 } }, '/api/bulletins/b1/draft', 'PUT'],
    [{ kind: 'discard', id: 'b1', body: { expectedVersion: 1 } }, '/api/bulletins/b1/discard', 'POST'],
    [{ kind: 'publish', id: 'b1', body: { expectedVersion: 1 } }, '/api/bulletins/b1/publish', 'POST'],
    [{ kind: 'change', id: 'b1', body: { expectedVersion: 1 } }, '/api/bulletins/b1', 'PUT'],
    [{ kind: 'post', id: 'b1', body: { expectedVersion: 1 } }, '/api/bulletins/b1/updates', 'POST'],
    [{ kind: 'correct', id: 'b1', updateId: 'u1', body: { expectedVersion: 1 } }, '/api/bulletins/b1/updates/u1', 'PUT'],
  ] as const)('sends %j with the version it read', async (action, url, method) => {
    const outcome = await sendBulletin(api as never, action as never, t);
    expect(api).toHaveBeenCalledWith(url, { method, body: action.body });
    expect(outcome).toEqual({ ok: true, id: 'b1', version: 2 });
    expect(toasts.value).toHaveLength(1);
  });

  it('answers the code of a refusal, without a toast and without sending again', async () => {
    api.mockRejectedValue({ data: { data: { code: 'CONCURRENT_MODIFICATION' } } });
    expect(await sendBulletin(api as never, { kind: 'publish', id: 'b1', body: { expectedVersion: 1 } }, t)).toEqual({ ok: false, code: 'CONCURRENT_MODIFICATION' });
    expect(api).toHaveBeenCalledTimes(1);
    expect(toasts.value).toEqual([]);
  });
});

describe('a new bulletin', () => {
  it('is read once it was created, so it can be published from the same screen', async () => {
    Object.assign(globalThis, { useApi: () => api, useI18n: () => ({ t }) });
    const bulletin = useBulletin(() => undefined);
    await bulletin.refresh();
    expect(api).not.toHaveBeenCalled();
    await bulletin.submit({ kind: 'create', body: { kind: 'INCIDENT', title: 'x', text: '', stage: 'INVESTIGATING', startedAt: null, components: [], audience: { kind: 'ALL' } } });
    expect(api).toHaveBeenLastCalledWith('/api/bulletins/b1');
    expect(bulletin.data.value).toEqual({ version: 2, id: 'b1' });
  });
});

describe('what a screen of bulletins keeps reading', () => {
  it('keeps what was read when a later reading fails, and says so', async () => {
    const read = vi.fn().mockResolvedValueOnce('first').mockRejectedValueOnce(new Error('down')).mockResolvedValue('third');
    const kept = useKept(read);
    await flushPromises();
    expect(kept.data.value).toBe('first');
    await kept.refresh();
    expect(kept.data.value).toBe('first');
    expect(kept.error.value).toBeInstanceOf(Error);
    await kept.refresh();
    expect([kept.data.value, kept.error.value]).toEqual(['third', undefined]);
  });

  it('keeps only the answer to the last reading asked', async () => {
    let late: (value: string) => void = () => undefined;
    const read = vi.fn().mockReturnValueOnce(new Promise((resolve) => (late = resolve))).mockResolvedValue('new');
    const kept = useKept(read);
    await kept.refresh();
    late('old');
    await flushPromises();
    expect(kept.data.value).toBe('new');
  });
});
