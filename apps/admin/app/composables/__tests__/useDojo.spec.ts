import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, reactive, ref } from 'vue';
import type { Ref } from 'vue';
import type { ApplicationId } from '../../utils/applications';
import { followProducts, useDojo } from '../useDojo';
import { followDetour, usePanelApplication } from '../usePanelApplication';

/** Dojo in the panel (ADR-0170 §8) outside Nuxt: its products are read only while it is open, and the product in use is the one chosen, whichever the application. */
let application: Ref<ApplicationId>;
let agent: Ref<unknown>;
let chosenProductId: Ref<string | undefined>;
let deskProductId: Ref<string | undefined>;
let route: { path: string; query: Record<string, unknown> };
let catalog: { data: Ref<unknown>; error: Ref<unknown>; status: Ref<string>; execute: ReturnType<typeof vi.fn> };
const items = [{ id: 'p1', name: 'Mesa de ayuda', active: true, access: 'EDITOR' }, { id: 'p2', name: 'Pagos', active: true, access: 'READER' }];

beforeEach(() => {
  application = ref<ApplicationId>('desk');
  agent = ref<unknown>();
  chosenProductId = ref<string | undefined>('p2');
  deskProductId = ref<string | undefined>();
  route = reactive({ path: '/dojo', query: {} });
  catalog = { data: ref(undefined), error: ref(undefined), status: ref('idle'), execute: vi.fn(() => void (catalog.status.value = 'pending')) };
  vi.stubGlobal('useApi', () => vi.fn());
  vi.stubGlobal('useFetch', () => catalog);
  vi.stubGlobal('useRoute', () => route);
  vi.stubGlobal('useWorkspace', () => ({ agent, chosenProductId, productId: deskProductId }));
  vi.stubGlobal('usePanelApplication', () => ({ application }));
});
afterEach(() => vi.unstubAllGlobals());

describe('the products of Dojo', () => {
  it('are read when Dojo opens, once, and never from Desk', async () => {
    useDojo();
    await nextTick();
    expect(catalog.execute).not.toHaveBeenCalled();
    application.value = 'dojo';
    await nextTick();
    useDojo(); // the page, after the layout
    await nextTick();
    expect(catalog.execute).toHaveBeenCalledOnce();
  });

  it('keep the product chosen in the panel when the agent has it here, and the first one otherwise', () => {
    catalog.data.value = { items };
    const dojo = useDojo();
    expect(dojo.product.value).toEqual(items[1]);
    chosenProductId.value = 'only-in-desk';
    expect(dojo.productId.value).toBe('p1');
  });

  it('are none while they are read', () => {
    expect(useDojo().productId.value).toBeUndefined();
  });

  it('say whether this installation keeps videos (ADR-0170 §1)', () => {
    const { videos } = useDojo();
    expect(videos.value).toBe(false);
    catalog.data.value = { items, videos: true };
    expect(videos.value).toBe(true);
    catalog.data.value = { items, videos: false };
    expect(videos.value).toBe(false);
  });

  it('say whether it has a service that writes their subtitles (ADR-0179 §7)', () => {
    const { captionGenerator } = useDojo();
    expect(captionGenerator.value).toBe(false);
    catalog.data.value = { items, videos: true, captionGenerator: true };
    expect(captionGenerator.value).toBe(true);
  });
});

// ADR-0170 §8: what the menu of Dojo shares with the one of Desk is about the product in use here.
describe('the configuration that Dojo shares with Desk', () => {
  beforeEach(() => {
    application.value = 'dojo';
    agent.value = { platformAdmin: true, memberships: [{ productId: 'p1', role: 'PRODUCT_ADMIN' }], knowledgeMemberships: [{ productId: 'p2', role: 'EDITOR' }] };
  });

  it('is offered for the product in use, to who administers it, and the one of the organization to its administrator', () => {
    const { navigation } = useDojo();
    expect(navigation.value.product).toBeNull(); // its products are being read
    expect(navigation.value.platform).not.toBeNull();
    catalog.data.value = { items };
    expect(navigation.value.product).toBeNull(); // p2, where they only write articles
    chosenProductId.value = 'p1';
    expect(navigation.value.product?.map((section) => section.to)).toEqual(['/product/topics', '/product/brand', '/product/identity']);
    agent.value = undefined;
    expect(navigation.value).toEqual({ work: null, product: null, platform: null, directory: null });
  });

  it('is left when it would be about another product than the one Dojo names', () => {
    catalog.data.value = { items };
    deskProductId.value = 'p1'; // p2 is nothing of theirs in Desk, which falls back to its first product
    route.path = '/product/brand';
    const { detour } = useDojo();
    expect(detour.value).toBe('/dojo');
    chosenProductId.value = 'p1';
    expect(detour.value).toBeUndefined();
  });

  it('waits for the product that the address names to be in use before it judges', () => {
    catalog.data.value = { items };
    deskProductId.value = 'p1'; // the one of the address, from the first render
    route.path = '/product/brand';
    route.query = { product: 'p1' };
    const { detour } = useDojo();
    expect(detour.value).toBeUndefined();
    chosenProductId.value = 'p1'; // the layout chooses it, and then drops it from the address
    route.query = {};
    expect(detour.value).toBeUndefined();
  });
});

describe('a product created, renamed or deactivated in the panel', () => {
  const arrange = (status: string) => {
    const products = ref<unknown>();
    const dojo = { status: ref(status), refresh: vi.fn(() => Promise.resolve()) };
    followProducts(products, dojo);
    return { products, dojo };
  };

  it('is read again for Dojo too, once it has its own list', async () => {
    const { products, dojo } = arrange('success');
    products.value = { items: [] }; // the first read tells nothing new
    await nextTick();
    expect(dojo.refresh).not.toHaveBeenCalled();
    products.value = { items: [{ id: 'p1' }] };
    await nextTick();
    expect(dojo.refresh).toHaveBeenCalledOnce();
    products.value = undefined; // the agent signed out
    await nextTick();
    expect(dojo.refresh).toHaveBeenCalledOnce();
  });

  it('asks nothing of a Dojo that was never opened', async () => {
    const { products, dojo } = arrange('idle');
    products.value = { items: [] };
    await nextTick();
    products.value = { items: [{ id: 'p1' }] };
    await nextTick();
    expect(dojo.refresh).not.toHaveBeenCalled();
  });
});

describe('the application open', () => {
  let cookie: Ref<unknown>;
  /** Another tab, or the same one loaded again: it has nothing but the cookie. */
  const openTab = (): void => {
    const states = new Map<string, Ref<unknown>>();
    vi.stubGlobal('useState', (key: string, init: () => unknown) => states.get(key) ?? states.set(key, ref(init())).get(key));
  };
  beforeEach(() => {
    cookie = ref<unknown>();
    openTab();
    vi.stubGlobal('useCookie', (_: string, options: { default: () => unknown }) => {
      cookie.value ??= options.default();
      return cookie;
    });
  });

  it('is remembered for the pages of neither, also when the tab is loaded again', () => {
    agent.value = { platformAdmin: false, memberships: [{ productId: 'p1', role: 'AGENT' }] };
    route.path = '/dojo';
    usePanelApplication().remember();
    route.path = '/profile';
    expect(usePanelApplication().application.value).toBe('dojo');
    openTab();
    route.path = '/platform/agents';
    expect(usePanelApplication().application.value).toBe('dojo');
  });

  it('is of the tab: what another one opens changes nothing here', () => {
    agent.value = { platformAdmin: false, memberships: [{ productId: 'p1', role: 'AGENT' }] };
    route.path = '/platform/agents';
    const here = usePanelApplication();
    here.remember();
    expect(here.application.value).toBe('desk');
    cookie.value = 'dojo';
    expect(here.application.value).toBe('desk');
  });

  it('sends nobody anywhere until it is known who they are', () => {
    agent.value = undefined;
    route.path = '/inbox';
    expect(usePanelApplication().detour.value).toBeUndefined();
    agent.value = { platformAdmin: false, memberships: [], knowledgeMemberships: [{ productId: 'p1', role: 'AUTHOR' }] };
    expect(usePanelApplication().detour.value).toBe('/dojo');
  });

  it('is left for the one the agent has only once the layout is mounted', async () => {
    const detour = ref<string | undefined>('/dojo');
    const navigate = vi.fn();
    let mounted = (): void => undefined;
    followDetour(detour, navigate, (hook) => (mounted = hook));
    expect(navigate).not.toHaveBeenCalled();
    mounted();
    expect(navigate).toHaveBeenCalledExactlyOnceWith('/dojo');
    detour.value = undefined;
    await nextTick();
    expect(navigate).toHaveBeenCalledOnce();
  });
});
