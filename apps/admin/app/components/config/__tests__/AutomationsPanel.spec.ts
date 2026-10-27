// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { AutomationRule } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import type { AutomationRuleActions } from '../../../composables/useAutomationRules';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
import AutomationsPanel from '../AutomationsPanel.vue';

const lookup = createLookup(EMPTY_DIRECTORY);

const rule: AutomationRule = {
  id: '00000000-0000-7000-8000-0000000000aa',
  productId: '00000000-0000-7000-8000-0000000000ab',
  name: 'Urgentes',
  enabled: true,
  position: 0,
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_PRIORITY', priority: 'URGENT' }],
  stopProcessing: false,
  version: 1,
  createdAt: '2026-10-24T12:00:00.000Z',
  updatedAt: '2026-10-24T12:00:00.000Z',
};

beforeEach(() => {
  vi.stubGlobal('useApi', () => vi.fn(() => Promise.resolve({ items: [], nextCursor: null })));
});
afterEach(() => {
  vi.unstubAllGlobals();
});

function make(remove: AutomationRuleActions['remove'] = vi.fn(() => Promise.resolve({ ok: true }))) {
  const actions: AutomationRuleActions = {
    enable: vi.fn(),
    disable: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    remove,
    reorder: vi.fn(),
  };
  const wrapper = mount(AutomationsPanel, { props: { productId: rule.productId, lookup, rules: [rule], actions }, attachTo: document.body });
  return { wrapper, remove };
}

const submitDelete = async () => {
  document.querySelector<HTMLFormElement>('[data-part="automation-delete-dialog"]')?.closest('form')?.dispatchEvent(new Event('submit', { cancelable: true }));
  await flushPromises();
};

describe('the run history dialog', () => {
  it('opens from the list and names the rule', async () => {
    const { wrapper } = make();
    await wrapper.get('[data-part="automation-runs"]').trigger('click');
    await flushPromises();
    expect(document.body.textContent).toContain(`Historial de ejecuciones — ${rule.name}`);
    wrapper.unmount();
  });
});

describe('deleting an automation rule', () => {
  it('keeps the dialog open with the refusal when remove fails', async () => {
    const remove = vi.fn(() => Promise.resolve({ ok: false, code: 'CONCURRENT_MODIFICATION' }));
    const { wrapper } = make(remove);
    await wrapper.get('[data-part="automation-delete"]').trigger('click');
    await submitDelete();
    expect(remove).toHaveBeenCalledWith(rule.id);
    expect(wrapper.find('[data-part="automation-delete-dialog"]').exists()).toBe(true);
    // ConfigDialog translates the problem code passed as :error.
    expect(document.body.querySelector('[data-part="error"]')?.textContent).toBe(es.errors.CONCURRENT_MODIFICATION);
    wrapper.unmount();
  });

  it('clears a stale delete error when the dialog opens again', async () => {
    const remove = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, code: 'CONCURRENT_MODIFICATION' })
      .mockResolvedValueOnce({ ok: true });
    const { wrapper } = make(remove);
    await wrapper.get('[data-part="automation-delete"]').trigger('click');
    await submitDelete();
    // ConfigDialog translates the problem code passed as :error.
    expect(document.body.querySelector('[data-part="error"]')?.textContent).toBe(es.errors.CONCURRENT_MODIFICATION);
    await wrapper.get('[data-part="automation-delete"]').trigger('click');
    expect(document.body.querySelector('[data-part="error"]')).toBeNull();
    await submitDelete();
    expect(remove).toHaveBeenCalledTimes(2);
    expect(wrapper.find('[data-part="automation-delete-dialog"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
