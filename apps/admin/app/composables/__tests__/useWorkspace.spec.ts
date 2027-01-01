import { describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import type { ProductRef } from '../../utils/navigation';
import { productInUse, requestedProduct } from '../../utils/product-address';
import type { AgentMe } from '@tasuke/sdk';
import { createMemoryHistory, createRouter } from 'vue-router';
import { useWorkspace, readHasDashboards, readHasOrganizationReports, readReportMinimumRole, readTimeInStatusMinimumRole, replaceQueryOf, selectProductFromAddress, selectProductFromAddressOnClient, switchProduct } from '../useWorkspace';

const PRODUCTS: ProductRef[] = [
  { id: 'p-ibu', name: 'iBuilder', prefix: 'IBU' },
  { id: 'p-pay', name: 'Payments', prefix: 'PAY' },
];

const setUp = (query: Record<string, unknown>, products: readonly ProductRef[] | undefined) => {
  const address = ref<Record<string, unknown>>(query);
  const list = ref<readonly ProductRef[] | undefined>(products);
  const select = vi.fn();
  const replaceQuery = vi.fn((next: Record<string, unknown>) => {
    address.value = next;
    return Promise.resolve();
  });
  selectProductFromAddress(address, list, { select, replaceQuery });
  return { address, list, select, replaceQuery };
};

describe('a product named in the panel address (ADR-0074 §2)', () => {
  it('selects it when the agent has it, then leaves the address without it, keeping the rest', () => {
    const { select, replaceQuery } = setUp({ product: 'p-pay', team: 't-1' }, PRODUCTS);
    expect(select).toHaveBeenCalledExactlyOnceWith('p-pay');
    expect(replaceQuery).toHaveBeenCalledExactlyOnceWith({ team: 't-1' });
  });

  it('ignores a product the agent does not have, and still leaves the address without it', () => {
    const { select, replaceQuery } = setUp({ product: 'p-other' }, PRODUCTS);
    expect(select).not.toHaveBeenCalled();
    expect(replaceQuery).toHaveBeenCalledExactlyOnceWith({});
  });

  it('waits for the agent products before deciding, and decides once they are read', async () => {
    const { list, select, replaceQuery } = setUp({ product: 'p-pay' }, undefined);
    expect(select).not.toHaveBeenCalled();
    expect(replaceQuery).not.toHaveBeenCalled();
    list.value = PRODUCTS;
    await nextTick();
    expect(select).toHaveBeenCalledExactlyOnceWith('p-pay');
    expect(replaceQuery).toHaveBeenCalledExactlyOnceWith({});
  });

  it('does nothing for an address without a product', async () => {
    const { address, select, replaceQuery } = setUp({ sort: 'triage' }, PRODUCTS);
    address.value = { sort: 'oldest' };
    await nextTick();
    expect(select).not.toHaveBeenCalled();
    expect(replaceQuery).not.toHaveBeenCalled();
  });

  it('selects the product of a later link opened in the same window', async () => {
    const { address, select } = setUp({}, PRODUCTS);
    address.value = { product: 'p-ibu' };
    await nextTick();
    expect(select).toHaveBeenCalledExactlyOnceWith('p-ibu');
  });
});

describe('when the product of the address is applied (R3 review)', () => {
  const arrange = (client: boolean) => {
    const address = ref<Record<string, unknown>>({ product: 'p-pay' });
    const select = vi.fn();
    const replaceQuery = vi.fn(() => Promise.resolve());
    let mounted: (() => void) | undefined;
    selectProductFromAddressOnClient(address, ref(PRODUCTS), { select, replaceQuery }, { client, onMounted: (hook) => (mounted = hook) });
    return { select, replaceQuery, mount: () => mounted?.() };
  };

  it('neither selects nor navigates during setup: only once the layout is mounted in the browser', () => {
    const { select, replaceQuery, mount } = arrange(true);
    expect(select).not.toHaveBeenCalled();
    expect(replaceQuery).not.toHaveBeenCalled();
    mount();
    expect(select).toHaveBeenCalledExactlyOnceWith('p-pay');
    expect(replaceQuery).toHaveBeenCalledExactlyOnceWith({});
  });

  it('never selects nor navigates outside the browser', () => {
    const { select, replaceQuery, mount } = arrange(false);
    mount();
    expect(select).not.toHaveBeenCalled();
    expect(replaceQuery).not.toHaveBeenCalled();
  });

  it('replaces the address on the same path with the same hash, and the chosen product stays in use once the parameter is gone', async () => {
    const route = { path: '/inbox/t-1', hash: '#escalations' };
    const router = { replace: vi.fn(() => Promise.resolve()) };
    const preferred = ref<string | undefined>('p-ibu');
    const address = ref<Record<string, unknown>>({ product: 'p-pay', full: '1' });
    const inUse = () => productInUse(PRODUCTS, preferred.value, requestedProduct(address.value));
    expect(inUse()).toBe('p-pay'); // from the first render

    const replace = replaceQueryOf(router, route);
    selectProductFromAddress(address, ref(PRODUCTS), {
      select: (id) => (preferred.value = id),
      replaceQuery: async (query) => {
        await replace(query);
        address.value = query;
      },
    });
    await nextTick();

    expect(router.replace).toHaveBeenCalledExactlyOnceWith({ path: '/inbox/t-1', query: { full: '1' }, hash: '#escalations' });
    expect(address.value).toEqual({ full: '1' });
    expect(inUse()).toBe('p-pay');
  });
});

describe('the least role that sees the CSAT report, for the menu (ADR-0089 §3, R3 review)', () => {
  const P = 'p-ibu';
  const agent = (memberships: AgentMe['memberships'], platformAdmin = false): AgentMe => ({
    kind: 'AGENT',
    id: 'a',
    displayName: 'Ada',
    active: true,
    platformAdmin,
    memberships,
    teamIds: [],
    tenant: { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' },
  });

  it.each(['AGENT', 'SUPERVISOR'] as const)('reads it from the survey settings of the product for a %s', async (role) => {
    const read = vi.fn(() => Promise.resolve({ reportMinimumRole: 'SUPERVISOR' as const }));
    expect(await readReportMinimumRole(agent([{ productId: P, role }]), P, read)).toBe('SUPERVISOR');
    expect(read).toHaveBeenCalledExactlyOnceWith(`/api/products/${P}/satisfaction-survey`);
  });

  it('reads nothing for the PRODUCT_ADMIN, who always reaches the report', async () => {
    const read = vi.fn();
    expect(await readReportMinimumRole(agent([{ productId: P, role: 'PRODUCT_ADMIN' }]), P, read)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('reads nothing for who has no role in the product, a platform admin included, nor without an agent or a product', async () => {
    const read = vi.fn();
    expect(await readReportMinimumRole(agent([{ productId: 'p-pay', role: 'AGENT' }], true), P, read)).toBeNull();
    expect(await readReportMinimumRole(undefined, P, read)).toBeNull();
    expect(await readReportMinimumRole(agent([{ productId: P, role: 'AGENT' }]), undefined, read)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('leaves it unknown when the settings cannot be read, which offers no entry', async () => {
    const read = vi.fn(() => Promise.reject(new Error('unavailable')));
    expect(await readReportMinimumRole(agent([{ productId: P, role: 'AGENT' }]), P, read)).toBeNull();
  });
});

describe('the least role that sees the time in status report, for the menu (ADR-0114)', () => {
  const P = 'p-ibu';
  const agent = (memberships: AgentMe['memberships']): AgentMe => ({
    kind: 'AGENT',
    id: 'a',
    displayName: 'Ada',
    active: true,
    platformAdmin: false,
    memberships,
    teamIds: [],
    tenant: { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' },
  });

  it('reads it from the setting of the report for a member below PRODUCT_ADMIN', async () => {
    const read = vi.fn(() => Promise.resolve({ minimumRole: 'AGENT' as const }));
    expect(await readTimeInStatusMinimumRole(agent([{ productId: P, role: 'SUPERVISOR' }]), P, read)).toBe('AGENT');
    expect(read).toHaveBeenCalledExactlyOnceWith(`/api/products/${P}/time-in-status-report`);
  });

  it('reads nothing for the PRODUCT_ADMIN, nor for who has no role in the product, nor without an agent or a product', async () => {
    const read = vi.fn();
    expect(await readTimeInStatusMinimumRole(agent([{ productId: P, role: 'PRODUCT_ADMIN' }]), P, read)).toBeNull();
    expect(await readTimeInStatusMinimumRole(agent([{ productId: 'p-pay', role: 'AGENT' }]), P, read)).toBeNull();
    expect(await readTimeInStatusMinimumRole(undefined, P, read)).toBeNull();
    expect(await readTimeInStatusMinimumRole(agent([{ productId: P, role: 'AGENT' }]), undefined, read)).toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('leaves it unknown when the setting cannot be read, which offers no entry', async () => {
    const read = vi.fn(() => Promise.reject(new Error('unavailable')));
    expect(await readTimeInStatusMinimumRole(agent([{ productId: P, role: 'AGENT' }]), P, read)).toBeNull();
  });
});

describe('whether the product has a report dashboard for the agent (ADR-0192)', () => {
  const P = 'p-ibu';
  const agent = (role: AgentMe['memberships'][number]['role'], productId = P) => ({ memberships: [{ productId, role }] }) as unknown as AgentMe;

  it('asks for the dashboards of a member below supervisor, which are the ones for their role', async () => {
    const read = vi.fn().mockResolvedValueOnce({ items: [{}] }).mockResolvedValueOnce({ items: [] });
    expect(await readHasDashboards(agent('AGENT'), P, read)).toBe(true);
    expect(await readHasDashboards(agent('VIEWER'), P, read)).toBe(false);
    expect(read).toHaveBeenCalledWith(`/api/products/${P}/report-dashboards`);
  });

  it('asks nothing for who builds them, nor for who has no role in the product, and offers no entry when it cannot be read', async () => {
    const read = vi.fn(() => Promise.reject(new Error('unavailable')));
    for (const who of [agent('SUPERVISOR'), agent('PRODUCT_ADMIN'), agent('AGENT', 'p-pay'), undefined]) expect(await readHasDashboards(who, P, read)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(await readHasDashboards(agent('AGENT'), P, read)).toBeNull();
  });
});

describe('whether there is a dashboard of several products for the agent (ADR-0192 §8)', () => {
  const agent = (...roles: AgentMe['memberships'][number]['role'][]) => ({ memberships: roles.map((role, at) => ({ productId: `p${at}`, role })) }) as unknown as AgentMe;

  it('asks the API, which knows what each one may read, for who cannot create one', async () => {
    const read = vi.fn().mockResolvedValueOnce({ items: [{}] }).mockResolvedValueOnce({ items: [] });
    expect(await readHasOrganizationReports(agent('AGENT', 'SUPERVISOR'), read)).toBe(true);
    expect(await readHasOrganizationReports(agent('VIEWER'), read)).toBe(false);
    expect(read).toHaveBeenCalledWith('/api/report-dashboards');
  });

  it('asks nothing for who creates them nor for who has no role, and offers no entry when it cannot be read', async () => {
    const read = vi.fn(() => Promise.reject(new Error('unavailable')));
    for (const who of [agent('SUPERVISOR', 'PRODUCT_ADMIN'), agent(), undefined]) expect(await readHasOrganizationReports(who, read)).toBeNull();
    expect(read).not.toHaveBeenCalled();
    expect(await readHasOrganizationReports(agent('AGENT'), read)).toBeNull();
  });
});

describe('another product chosen in the rail', () => {
  const OPEN_TICKET = { path: '/inbox/tk-1', params: { view: 'inbox', id: 'tk-1' }, query: { topic: 'tp-1' } };
  const arrange = () => {
    const done: string[] = [];
    const select = vi.fn((id: string) => void done.push(`select ${id}`));
    const navigate = vi.fn((to: { path: string }) => Promise.resolve().then(() => void done.push(`navigate ${to.path}`)));
    const replace = vi.fn((to: { path: string }) => Promise.resolve().then(() => void done.push(`replace ${to.path}`)));
    return { done, select, navigate, replace };
  };

  it('closes the open ticket first, and only then changes the product, so the ticket is never shown with the people of the other one', async () => {
    const { done, select, navigate, replace } = arrange();
    await switchProduct('p-pay', 'p-ibu', OPEN_TICKET, { select, navigate, replace });
    expect(done).toEqual(['navigate /inbox', 'select p-pay']);
    expect(navigate).toHaveBeenCalledExactlyOnceWith({ path: '/inbox', query: {} });
  });

  it('closes an open escalation the same way, back to the queue of escalations', async () => {
    const { done, select, navigate, replace } = arrange();
    await switchProduct('p-pay', 'p-ibu', { path: '/escalations/e-1', params: { id: 'e-1' }, query: {} }, { select, navigate, replace });
    expect(done).toEqual(['navigate /escalations', 'select p-pay']);
  });

  it('only changes the product where no record is open: the screen stays', async () => {
    const { done, select, navigate, replace } = arrange();
    await switchProduct('p-pay', 'p-ibu', { path: '/inbox', params: { view: 'inbox' }, query: { status: 'NEW' } }, { select, navigate, replace });
    expect(done).toEqual(['select p-pay']);
  });

  it('drops the filters of the product left behind first, in place: going back never returns to a list filtered by what the product in use does not have', async () => {
    const { done, select, navigate, replace } = arrange();
    await switchProduct('p-pay', 'p-ibu', { path: '/inbox', params: { view: 'inbox' }, query: { topic: 'tp-1', priority: 'URGENT' } }, { select, navigate, replace });
    expect(done).toEqual(['replace /inbox', 'select p-pay']);
    expect(replace).toHaveBeenCalledExactlyOnceWith({ path: '/inbox', query: { priority: 'URGENT' } });
  });

  it('keeps the product when the agent stays with what they had not saved in an article', async () => {
    const { done, select, replace } = arrange();
    const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/:all(.*)*', component: {} }] });
    router.beforeEach(() => false);
    await switchProduct('p-pay', 'p-ibu', { path: '/dojo/articles/a-1', params: { id: 'a-1' }, query: {} }, { select, navigate: ({ path }) => router.push(path), replace });
    expect(done).toEqual([]);
  });

  it('leaves the open ticket alone when the product chosen is the one in use', async () => {
    const { done, select, navigate, replace } = arrange();
    await switchProduct('p-ibu', 'p-ibu', OPEN_TICKET, { select, navigate, replace });
    expect(done).toEqual([]);
  });
});

describe('what the menu reads besides the agent and the products', () => {
  it('is asked for once, however many parts of the page use the workspace at the same time', () => {
    const asked: Array<{ dedupe?: string } | undefined> = [];
    const idle = () => ({ data: ref(null), error: ref(null), status: ref('idle'), refresh: () => Promise.resolve() });
    Object.assign(globalThis, {
      useApi: () => vi.fn(),
      useRoute: () => ({ query: {}, params: {} }),
      useFetch: idle,
      useCookie: () => ref(undefined),
      useState: (_key: string, first: () => unknown) => ref(first()),
      useAsyncData: (_key: unknown, _read: unknown, options?: { dedupe?: string }) => {
        asked.push(options);
        return idle();
      },
    });
    useWorkspace();
    expect(asked.length).toBeGreaterThan(0);
    // By default every one of them cancels the read under way and asks again: eighteen reads of each on one page.
    for (const options of asked) expect(options).toMatchObject({ dedupe: 'defer' });
  });
});
