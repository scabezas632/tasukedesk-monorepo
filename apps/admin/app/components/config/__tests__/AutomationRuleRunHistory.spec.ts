// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { AutomationRule, AutomationRuleRun } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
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

const runOlder: AutomationRuleRun = {
  ...run,
  id: '00000000-0000-7000-8000-0000000000f3',
  ranAt: '2026-10-23T12:00:00.000Z',
};

const apiError = Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } });

let api: Mock<(url: string, options?: Record<string, unknown>) => Promise<unknown>>;

beforeEach(() => {
  api = vi.fn(() => Promise.resolve({ items: [run], nextCursor: null }));
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const mountHistory = (props = { productId: rule.productId, rule }) =>
  mount(AutomationRuleRunHistory, {
    props,
    global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  });

describe('the run history of an automation rule', () => {
  it('loads runs and shows the time-check label when the event is null', async () => {
    const wrapper = mountHistory({ productId: rule.productId, rule });
    await flushPromises();
    expect(api).toHaveBeenCalledWith(expect.stringContaining(`/automation-rules/${rule.id}/runs`));
    expect(wrapper.get('[data-part="automation-run-row"]').text()).toContain(es.config.automations.runs.timeCheck);
    expect(wrapper.get('[data-part="automation-run-row"]').text()).toContain(es.config.automations.runs.action.SET_PRIORITY);
    wrapper.unmount();
  });

  it('says when the rule has never run', async () => {
    api.mockResolvedValue({ items: [], nextCursor: null });
    const wrapper = mountHistory();
    await flushPromises();
    expect(wrapper.text()).toContain(es.config.automations.runs.none);
    wrapper.unmount();
  });

  it('shows a load error and recovers on retry', async () => {
    api.mockRejectedValueOnce(apiError).mockResolvedValueOnce({ items: [run], nextCursor: null });
    const wrapper = mountHistory();
    await flushPromises();
    expect(wrapper.text()).toContain(es.config.automations.runs.loadError);
    await wrapper.get('[data-part="automation-runs-retry"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledTimes(2);
    expect(wrapper.findAll('[data-part="automation-run-row"]')).toHaveLength(1);
    wrapper.unmount();
  });

  it('appends older runs when the next page loads', async () => {
    api.mockImplementation((url: string) => {
      if (url.includes('cursor=page-2')) return Promise.resolve({ items: [runOlder], nextCursor: null });
      return Promise.resolve({ items: [run], nextCursor: 'page-2' });
    });
    const wrapper = mountHistory();
    await flushPromises();
    await wrapper.get('[data-part="automation-runs-more"]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('[data-part="automation-run-row"]')).toHaveLength(2);
    wrapper.unmount();
  });

  it('keeps loaded runs when an older page fails', async () => {
    api.mockImplementation((url: string) => {
      if (url.includes('cursor=page-2')) return Promise.reject(apiError);
      return Promise.resolve({ items: [run], nextCursor: 'page-2' });
    });
    const wrapper = mountHistory();
    await flushPromises();
    await wrapper.get('[data-part="automation-runs-more"]').trigger('click');
    await flushPromises();
    expect(wrapper.text()).toContain(es.config.automations.runs.moreError);
    expect(wrapper.findAll('[data-part="automation-run-row"]')).toHaveLength(1);
    wrapper.unmount();
  });
});
