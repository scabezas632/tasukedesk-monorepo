// @vitest-environment happy-dom
import { flushPromises } from '@vue/test-utils';
import type { AutomationRule } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { effectScope, reactive, ref } from 'vue';
import type { Ref } from 'vue';
import { suggestionQuery } from '../../utils/missing-fields-suggestion';
import { useSuggestedRule } from '../useSuggestedRule';

const TOPIC = '00000000-0000-7000-8000-0000000000a1';

/** ADR-0145 §4: the address of a suggestion opens the editor once, with a rule worked out from the rules read there. */
describe('useSuggestedRule', () => {
  const scopes: ReturnType<typeof effectScope>[] = [];
  afterEach(() => {
    scopes.splice(0).forEach((scope) => scope.stop());
    vi.unstubAllGlobals();
  });
  const start = (query: Record<string, string>, rules: Ref<readonly AutomationRule[] | undefined>, settings: () => Promise<unknown> = () => Promise.resolve({ customerLanguage: 'en' })) => {
    const api = vi.fn(settings);
    const route = reactive({ path: '/product/automations', query });
    const replace = vi.fn((to: { query: Record<string, string> }) => {
      route.query = to.query;
      return Promise.resolve();
    });
    vi.stubGlobal('useApi', () => api);
    vi.stubGlobal('useRoute', () => route);
    vi.stubGlobal('useRouter', () => ({ replace }));
    const scope = effectScope();
    scopes.push(scope);
    return { api, route, replace, ...scope.run(() => useSuggestedRule(ref('p1'), rules))! };
  };

  it('does not hold the page nor read anything for an address without a suggestion', async () => {
    const { api, replace, opening, settled } = start({ product: 'p1' }, ref([]));
    expect(settled.value).toBe(true);
    await flushPromises();
    expect(opening.value).toBeUndefined();
    expect(api).not.toHaveBeenCalled();
    expect(replace).not.toHaveBeenCalled();
  });

  it('waits for the rules, opens the rule in the language of the customer and names it in the address instead of the suggestion', async () => {
    const rules = ref<readonly AutomationRule[]>();
    const { api, replace, opening, settled } = start({ ...suggestionQuery(TOPIC), product: 'p1' }, rules);
    await flushPromises();
    expect(settled.value).toBe(false);
    rules.value = [];
    await flushPromises();
    expect(settled.value).toBe(true);
    expect(api).toHaveBeenCalledWith('/api/products/p1/reply-settings');
    expect(opening.value).toMatchObject({ kind: 'CREATE', draft: { name: 'Ask for the missing information', enabled: false } });
    expect(replace).toHaveBeenCalledExactlyOnceWith({ path: '/product/automations', query: { product: 'p1', rule: 'new' } });
    rules.value = [];
    await flushPromises();
    expect(replace).toHaveBeenCalledOnce(); // reading the rules again, after a save, opens nothing
  });

  it('shows the list only once the address names the rule, and drops the suggestion when it names another or none', async () => {
    const { route, replace, opening, settled } = start(suggestionQuery(TOPIC), ref([]));
    const settledThen: boolean[] = [];
    replace.mockImplementationOnce((to: { query: Record<string, string> }) => {
      settledThen.push(settled.value);
      route.query = to.query;
      return Promise.resolve();
    });
    await flushPromises();
    expect(settledThen).toEqual([false]);
    expect(opening.value?.kind).toBe('CREATE');
    route.query = {};
    expect(opening.value).toBeUndefined();
    route.query = { rule: 'new' }; // «Nueva regla» later starts from nothing
    expect(opening.value).toBeUndefined();
  });

  it('opens the list when a rule already asks for the fields of the topic', async () => {
    const asking = {
      id: 'r1', enabled: true, trigger: { type: 'EVENT', event: 'TOPIC_CHANGED' }, conditions: { all: [], any: [] },
      actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: '{{ticket.missingFields}} {{ticket.missingFieldsLink}}' }],
    } as unknown as AutomationRule;
    const { replace, opening, settled } = start({ ...suggestionQuery(TOPIC), product: 'p1' }, ref([asking]));
    await flushPromises();
    expect(opening.value).toBeUndefined();
    expect(settled.value).toBe(true);
    expect(replace).toHaveBeenCalledExactlyOnceWith({ path: '/product/automations', query: { product: 'p1' } });
  });

  it('writes in Spanish when the language cannot be read', async () => {
    const { opening } = start(suggestionQuery(TOPIC), ref([]), () => Promise.reject(new Error('down')));
    await flushPromises();
    expect(opening.value?.draft.name).toBe('Pedir los datos que faltan');
  });
});
