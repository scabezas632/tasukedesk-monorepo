// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useSubscriptions } from '../useSubscriptions';

const COMPANY = '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const CONTACT = '3b9f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a77';
const refusal = (status: number, code: string) => Object.assign(new Error(code), { statusCode: status, data: { data: { code } } });
const entry = (target: 'COMPANY' | 'CONTACT', targetId: string, name: string | null = 'Acme') => ({ target, targetId, name, companyName: null, createdAt: '2026-12-03T10:00:00.000Z' });

let api: ReturnType<typeof vi.fn>;
let list: Array<ReturnType<typeof entry>>;
let listFails: boolean;
let putFails: Error | undefined;

beforeEach(() => {
  list = [];
  listFails = false;
  putFails = undefined;
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (url === '/api/me/subscriptions') return listFails ? Promise.reject(refusal(503, 'API_UNREACHABLE')) : Promise.resolve({ items: list });
    if (options?.method === 'PUT') {
      if (putFails !== undefined) return Promise.reject(putFails);
      list = [...list, entry(url.includes('/companies/') ? 'COMPANY' : 'CONTACT', url.split('/').pop() ?? '')];
      return Promise.resolve(undefined);
    }
    if (options?.method === 'DELETE') {
      list = list.filter((item) => !url.endsWith(item.targetId));
      return Promise.resolve(undefined);
    }
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  Object.assign(globalThis, { useApi: () => api });
});

describe('the list of what the agent follows', () => {
  it('reads the list once and says whether a target is followed', async () => {
    list = [entry('COMPANY', COMPANY)];
    const subscriptions = useSubscriptions();
    expect(subscriptions.status.value).toBe('loading');
    await subscriptions.load();
    expect(subscriptions.status.value).toBe('ready');
    expect(subscriptions.isFollowing('COMPANY', COMPANY)).toBe(true);
    expect(subscriptions.isFollowing('CONTACT', COMPANY)).toBe(false);
  });

  it('says it could not read the list, and reads it again on request', async () => {
    listFails = true;
    const subscriptions = useSubscriptions();
    await subscriptions.load();
    expect(subscriptions.status.value).toBe('error');
    listFails = false;
    await subscriptions.load();
    expect(subscriptions.status.value).toBe('ready');
  });

  it('follows a contact through the BFF and shows it followed', async () => {
    const subscriptions = useSubscriptions();
    await subscriptions.load();
    await subscriptions.follow('CONTACT', CONTACT);
    expect(api).toHaveBeenCalledWith(`/api/me/subscriptions/contacts/${CONTACT}`, { method: 'PUT' });
    expect(subscriptions.isFollowing('CONTACT', CONTACT)).toBe(true);
  });

  it('follows a company, then reads the list again for its name and date', async () => {
    const subscriptions = useSubscriptions();
    await subscriptions.load();
    await subscriptions.follow('COMPANY', COMPANY);
    await flushPromises();
    expect(api).toHaveBeenCalledWith(`/api/me/subscriptions/companies/${COMPANY}`, { method: 'PUT' });
    expect(subscriptions.items.value.find((item) => item.targetId === COMPANY)?.name).toBe('Acme');
  });

  it('refuses a follow the API refused, and leaves the target unfollowed', async () => {
    putFails = refusal(422, 'SUBSCRIPTION_LIMIT_REACHED');
    const subscriptions = useSubscriptions();
    await subscriptions.load();
    await expect(subscriptions.follow('COMPANY', COMPANY)).rejects.toBe(putFails);
    expect(subscriptions.isFollowing('COMPANY', COMPANY)).toBe(false);
  });

  it('unfollows a company through the BFF and shows it unfollowed', async () => {
    list = [entry('COMPANY', COMPANY)];
    const subscriptions = useSubscriptions();
    await subscriptions.load();
    await subscriptions.unfollow('COMPANY', COMPANY);
    expect(api).toHaveBeenCalledWith(`/api/me/subscriptions/companies/${COMPANY}`, { method: 'DELETE' });
    expect(subscriptions.isFollowing('COMPANY', COMPANY)).toBe(false);
  });
});
