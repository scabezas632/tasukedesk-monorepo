import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { effectScope, reactive, ref } from 'vue';
import type { EffectScope, Ref } from 'vue';
import { useDojo } from '../useDojo';
import { usePanelApplication } from '../usePanelApplication';
import { useWorkspace } from '../useWorkspace';

/**
 * ADR-0170 §8: the menu of Dojo offers the configuration of its product in use, on pages that are about Desk's. Each application has its own list, so both have to be in the same product
 * whenever one of those pages is offered: its link would lead back to the start of Dojo otherwise (`productDetour`). Everything is the real thing here but what is read, and the lists are
 * as the panel gets them, by name: Desk's has the products of the agent's roles there, the administrator of the organization's too (`server/api/products/index.get.ts`), and Dojo's those
 * of either application.
 */
const NAMES = { p1: 'Ventas', p2: 'Mesa de ayuda', p3: 'Pagos' } as const;
type ProductId = keyof typeof NAMES;
const PRODUCTS = Object.keys(NAMES) as ProductId[];
const ROLES = ['none', 'AGENT', 'PRODUCT_ADMIN', 'EDITOR'] as const; // the last one is of Dojo
type Agent = { readonly platformAdmin: boolean } & Readonly<Record<ProductId, (typeof ROLES)[number]>>;
const EVERY_AGENT: readonly Agent[] = [false, true].flatMap((platformAdmin) => ROLES.flatMap((p1) => ROLES.flatMap((p2) => ROLES.map((p3) => ({ platformAdmin, p1, p2, p3 })))));

const byName = (ids: readonly ProductId[]) => ids.map((id) => ({ id, name: NAMES[id] })).sort((a, b) => a.name.localeCompare(b.name));

let route: { path: string; query: Record<string, unknown>; params: Record<string, unknown> };
let scope: EffectScope;
beforeEach(() => {
  vi.stubGlobal('useApi', () => vi.fn());
  vi.stubGlobal('useRoute', () => route);
  vi.stubGlobal('useAsyncData', () => ({ data: ref(null) }));
  vi.stubGlobal('useWorkspace', useWorkspace);
  vi.stubGlobal('usePanelApplication', usePanelApplication);
});
afterEach(() => vi.unstubAllGlobals());

/** The panel of an agent who comes from Dojo and chose this product last. */
function open(agent: Agent, chosen: string | undefined) {
  const memberships = PRODUCTS.filter((id) => agent[id] === 'AGENT' || agent[id] === 'PRODUCT_ADMIN').map((productId) => ({ productId, role: agent[productId] }));
  const knowledgeMemberships = PRODUCTS.filter((id) => agent[id] === 'EDITOR').map((productId) => ({ productId, role: agent[productId] }));
  const read: Readonly<Record<string, unknown>> = {
    '/api/me': { kind: 'AGENT', id: 'a', platformAdmin: agent.platformAdmin, memberships, knowledgeMemberships },
    '/api/products': { items: byName(memberships.map(({ productId }) => productId)) },
    '/api/knowledge/products': { items: byName(PRODUCTS.filter((id) => agent[id] !== 'none')) },
  };
  const states = new Map<string, Ref<unknown>>();
  const cookies: Readonly<Record<string, string | undefined>> = { tasuke_product: chosen, tasuke_application: 'dojo' };
  route = reactive({ path: '/dojo', query: {}, params: {} });
  vi.stubGlobal('useFetch', (url: string) => ({ data: ref(read[url]), error: ref(), status: ref('success'), execute: vi.fn(), refresh: vi.fn() }));
  vi.stubGlobal('useCookie', (name: string) => ref(cookies[name]));
  vi.stubGlobal('useState', (key: string, init: () => unknown) => states.get(key) ?? states.set(key, ref(init())).get(key));
  scope = effectScope();
  return scope.run(() => ({ dojo: useDojo(), desk: useWorkspace(), panel: usePanelApplication() }))!;
}

describe('every page of the product that the menu of Dojo offers', () => {
  it.each<[string, string | undefined]>([['no product was chosen yet', undefined], ...PRODUCTS.map((id): [string, string] => [`«${NAMES[id]}» was chosen last`, id]), ['the one chosen last is no longer theirs', 'gone']])(
    'opens, and is about the product the menu names, when %s',
    (_, chosen) => {
      let offered = 0;
      for (const agent of EVERY_AGENT) {
        const { dojo, desk, panel } = open(agent, chosen);
        for (const { to } of dojo.navigation.value.product ?? []) {
          const which = `${to} for ${JSON.stringify(agent)}`;
          route.path = to;
          expect(panel.application.value, which).toBe('dojo');
          expect(desk.productId.value, which).toBe(dojo.productId.value);
          expect(dojo.detour.value, which).toBeUndefined();
          offered += 1;
        }
        scope.stop();
      }
      expect(offered).toBeGreaterThan(0);
    },
  );
});
