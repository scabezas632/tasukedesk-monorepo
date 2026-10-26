// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { AutomationRule, AutomationRuleRun } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import AutomationRuleRunHistory from '../AutomationRuleRunHistory.vue';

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

const run: AutomationRuleRun = {
  id: '00000000-0000-7000-8000-0000000000f1',
  ticketId: '00000000-0000-7000-8000-0000000000f2',
  event: null,
  ranAt: '2026-10-24T12:00:00.000Z',
  actions: [{ type: 'SET_PRIORITY', outcome: 'DONE' }],
};

let api: ReturnType<typeof vi.fn>;

beforeEach(() => {
  api = vi.fn(() => Promise.resolve({ items: [run], nextCursor: null }));
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('the run history of an automation rule', () => {
  it('loads runs and shows the time-check label when the event is null', async () => {
    const wrapper = mount(AutomationRuleRunHistory, { props: { productId: rule.productId, rule }, attachTo: document.body });
    await flushPromises();
    expect(api).toHaveBeenCalledWith(expect.stringContaining(`/automation-rules/${rule.id}/runs`));
    expect(wrapper.get('[data-part="automation-run-row"]').text()).toContain(es.config.automations.runs.timeCheck);
    expect(wrapper.get('[data-part="automation-run-row"]').text()).toContain(es.config.automations.runs.action.SET_PRIORITY);
    wrapper.unmount();
  });

  it('says when the rule has never run', async () => {
    api.mockResolvedValue({ items: [], nextCursor: null });
    const wrapper = mount(AutomationRuleRunHistory, { props: { productId: rule.productId, rule } });
    await flushPromises();
    expect(wrapper.text()).toContain(es.config.automations.runs.none);
    wrapper.unmount();
  });
});
