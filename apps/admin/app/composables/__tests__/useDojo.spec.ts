import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextTick, ref } from 'vue';
import type { Ref } from 'vue';
import type { ApplicationId } from '../../utils/applications';
import { useDojo } from '../useDojo';
import { followDetour, usePanelApplication } from '../usePanelApplication';

/** Dojo in the panel (ADR-0170 §8) outside Nuxt: its products are read only while it is open, and the product in use is the one chosen, whichever the application. */
let application: Ref<ApplicationId>;
let chosenProductId: Ref<string | undefined>;
let catalog: { data: Ref<unknown>; error: Ref<unknown>; status: Ref<string>; execute: ReturnType<typeof vi.fn> };
const items = [{ id: 'p1', name: 'Mesa de ayuda', active: true, access: 'EDITOR' }, { id: 'p2', name: 'Pagos', active: true, access: 'READER' }];

beforeEach(() => {
  application = ref<ApplicationId>('desk');
  chosenProductId = ref<string | undefined>('p2');
  catalog = { data: ref(undefined), error: ref(undefined), status: ref('idle'), execute: vi.fn(() => void (catalog.status.value = 'pending')) };
  vi.stubGlobal('useApi', () => vi.fn());
  vi.stubGlobal('useFetch', () => catalog);
  vi.stubGlobal('useWorkspace', () => ({ chosenProductId }));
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
});

describe('the application open', () => {
  const route = { path: '/dojo' };
  const agent = ref<unknown>();
  beforeEach(() => {
    vi.stubGlobal('useRoute', () => route);
    const states = new Map<string, Ref<unknown>>();
    vi.stubGlobal('useState', (key: string, init: () => unknown) => states.get(key) ?? states.set(key, ref(init())).get(key));
    vi.stubGlobal('useWorkspace', () => ({ agent }));
  });

  it('is remembered for the pages of neither', () => {
    agent.value = { platformAdmin: false, memberships: [{ productId: 'p1', role: 'AGENT' }] };
    route.path = '/dojo';
    usePanelApplication().remember();
    route.path = '/profile';
    expect(usePanelApplication().application.value).toBe('dojo');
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
