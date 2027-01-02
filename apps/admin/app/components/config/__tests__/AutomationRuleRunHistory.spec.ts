// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { AutomationRule, AutomationRuleRun } from '@tasuke/sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import { createLookup, EMPTY_DIRECTORY } from '../../../utils/directory';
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
  ticket: { number: 'IBU-1051', subject: 'Olvidé mi clave' },
  event: 'TICKET_CREATED',
  ranAt: '2026-10-24T12:00:00.000Z',
  actions: [{ type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } }],
};

const runOlder: AutomationRuleRun = { ...run, id: '00000000-0000-7000-8000-0000000000f3', ranAt: '2026-10-23T12:00:00.000Z' };

const apiError = Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } });

let api: Mock<(url: string, options?: Record<string, unknown>) => Promise<unknown>>;

beforeEach(() => {
  api = vi.fn(() => Promise.resolve({ items: [run], nextCursor: null }));
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const runs = es.config.automations.runs;
const mountHistory = async (...items: AutomationRuleRun[]) => {
  if (items.length > 0) api.mockResolvedValue({ items, nextCursor: null });
  const wrapper = mount(AutomationRuleRunHistory, {
    props: { productId: rule.productId, rule, names: { lookup: createLookup(EMPTY_DIRECTORY), aliases: undefined, customFields: undefined } },
    global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } },
  });
  await flushPromises();
  return wrapper;
};
type Mounted = Awaited<ReturnType<typeof mountHistory>>;
const cells = (wrapper: Mounted, part: string): string[] => wrapper.findAll(`[data-part="${part}"]`).map((cell) => cell.text().replace(/\s+/g, ' '));

describe('the run history of an automation rule', () => {
  it('says what the rule is, and for each run the ticket, the values before and after, and the result', async () => {
    const wrapper = await mountHistory();
    expect(api).toHaveBeenCalledWith(expect.stringContaining(`/automation-rules/${rule.id}/runs`));
    expect(wrapper.get('[data-part="run-sentence"]').text()).toBe('Cuando se crea un ticket, cambia la prioridad a Urgente.');
    expect(wrapper.findAll('th').map((th) => th.text())).toEqual(['Cuándo', 'Ticket', 'Qué hizo', 'Resultado']);
    expect(cells(wrapper, 'run-ticket')).toEqual(['IBU-1051Olvidé mi clave']);
    expect(wrapper.get('[data-part="run-ticket"] a').attributes('href')).toBe(`/inbox/${run.ticketId}`);
    expect(cells(wrapper, 'run-what')).toEqual([`Prioridad: Normal →${runs.became} Alta`]);
    expect(cells(wrapper, 'run-outcome')).toEqual(['Hecho']);
    wrapper.unmount();
  });

  it('gives each action of a run its own result, under one date and one ticket', async () => {
    const wrapper = await mountHistory({
      ...run,
      actions: [
        { type: 'SET_PRIORITY', outcome: 'UNCHANGED', change: { from: 'HIGH', to: 'HIGH' } },
        { type: 'SET_STATUS_CATEGORY', outcome: 'REFUSED', code: 'NO_TRANSITION_TO_CATEGORY' },
      ],
    });
    expect(wrapper.findAll('[data-part="automation-run-row"]')).toHaveLength(1);
    expect(cells(wrapper, 'run-ticket')).toHaveLength(1);
    expect(wrapper.get('[data-part="run-ticket"]').attributes('rowspan')).toBe('2');
    expect(cells(wrapper, 'run-what')).toEqual(['La prioridad ya era Alta', `${runs.action.SET_STATUS_CATEGORY}${es.config.automations.refusal.NO_TRANSITION_TO_CATEGORY}`]);
    expect(cells(wrapper, 'run-outcome')).toEqual(['Sin cambios', 'Rechazado']);
    wrapper.unmount();
  });

  it('says that the data of the ticket are frozen in the place of its subject (ADR-0191 §5)', async () => {
    const wrapper = await mountHistory({ ...run, ticket: { number: 'IBU-1051', subject: null, contentWithheld: true } });
    expect(wrapper.get('.automation-runs__subject').text()).toBe('Datos congelados');
  });

  it('never links a ticket the reader does not see any more, and says when one has no subject', async () => {
    const wrapper = await mountHistory({ ...run, ticket: null }, { ...runOlder, ticket: { number: 'IBU-9', subject: null } });
    expect(cells(wrapper, 'run-ticket')).toEqual([runs.ticketGone, 'IBU-9Sin asunto']);
    expect(wrapper.findAll('[data-part="run-ticket"] a')).toHaveLength(1);
    wrapper.unmount();
  });

  it('says what triggered a run only when the rule was triggered by something else then', async () => {
    const wrapper = await mountHistory(run, { ...runOlder, event: null });
    const [same, other] = wrapper.findAll('[data-part="automation-run-row"]').map((row) => row.text());
    expect(same).not.toContain(es.config.automations.trigger.event.TICKET_CREATED);
    expect(other).toContain(runs.timeCheck);
    wrapper.unmount();
  });

  it('goes back to the rules', async () => {
    const wrapper = await mountHistory();
    await wrapper.get('[data-part="automation-cancel"]').trigger('click');
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });

  it('says when the rule applied to no ticket', async () => {
    api.mockResolvedValue({ items: [], nextCursor: null });
    const wrapper = await mountHistory();
    expect(wrapper.text()).toContain(runs.none);
    expect(wrapper.find('table').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows a load error and recovers on retry', async () => {
    api.mockRejectedValueOnce(apiError).mockResolvedValueOnce({ items: [run], nextCursor: null });
    const wrapper = await mountHistory();
    expect(wrapper.text()).toContain(runs.loadError);
    await wrapper.get('[data-part="automation-runs-retry"]').trigger('click');
    await flushPromises();
    expect(api).toHaveBeenCalledTimes(2);
    expect(wrapper.findAll('[data-part="automation-run-row"]')).toHaveLength(1);
    wrapper.unmount();
  });

  it.each([
    ['appends older runs when the next page loads', () => Promise.resolve({ items: [runOlder], nextCursor: null }), 2, false],
    ['keeps loaded runs when an older page fails', () => Promise.reject(apiError), 1, true],
  ])('%s', async (_, older, rows, failed) => {
    api.mockImplementation((url: string) => (url.includes('cursor=page-2') ? older() : Promise.resolve({ items: [run], nextCursor: 'page-2' })));
    const wrapper = await mountHistory();
    await wrapper.get('[data-part="automation-runs-more"]').trigger('click');
    await flushPromises();
    expect(wrapper.findAll('[data-part="automation-run-row"]')).toHaveLength(rows);
    expect(wrapper.text().includes(runs.moreError)).toBe(failed);
    wrapper.unmount();
  });
});
