// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Mock } from 'vitest';
import { flushPromises } from '@vue/test-utils';
import { effectScope, nextTick, ref } from 'vue';
import type { AutomationRule } from '@tasuke/sdk';
import { emptyRuleDraft } from '../../utils/automation-rule-draft';
import { useAutomationRules } from '../useAutomationRules';

interface Pending {
  resolve: (value: { items: AutomationRule[]; version: number }) => void;
}

const rule = (id: string, productId: string): AutomationRule => ({
  id,
  productId,
  name: id,
  enabled: true,
  position: 0,
  trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
  conditions: { all: [], any: [] },
  actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }],
  stopProcessing: false,
  version: 1,
  createdAt: '2026-10-24T12:00:00.000Z',
  updatedAt: '2026-10-24T12:00:00.000Z',
});

let pending: Pending[];
let api: Mock<(url: string, options?: Record<string, unknown>) => Promise<unknown>>;
let scope: ReturnType<typeof effectScope>;

beforeEach(() => {
  pending = [];
  api = vi.fn(
    () =>
      new Promise<{ items: AutomationRule[]; version: number }>((resolve) => {
        pending.push({ resolve });
      }),
  );
  vi.stubGlobal('useApi', () => api);
});
afterEach(() => {
  scope?.stop();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const settle = async (): Promise<void> => {
  await flushPromises();
  await nextTick();
};

const mount = (productId = ref<string | undefined>('p1'), active = ref(true)) => {
  scope = effectScope();
  return scope.run(() => useAutomationRules(productId, active))!;
};

describe('useAutomationRules', () => {
  it('ignores a stale list answer when the product changes before it arrives', async () => {
    const productId = ref<string | undefined>('p1');
    const active = ref(true);
    const { items } = mount(productId, active);
    await settle();
    expect(pending).toHaveLength(1);

    productId.value = 'p2';
    await settle();
    expect(pending).toHaveLength(2);

    pending[1]?.resolve({ items: [rule('r2', 'p2')], version: 2 });
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1')], version: 1 });
    await settle();

    expect(api).toHaveBeenNthCalledWith(1, '/api/products/p1/automation-rules');
    expect(api).toHaveBeenNthCalledWith(2, '/api/products/p2/automation-rules');
    expect(items.value.map((item) => item.id)).toEqual(['r2']);
  });

  it('does not apply a list answer after entitlement ends while the fetch was in flight', async () => {
    const productId = ref<string | undefined>('p1');
    const active = ref(true);
    const { items, status } = mount(productId, active);
    await settle();
    expect(api).toHaveBeenCalledTimes(1);

    active.value = false;
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1')], version: 1 });
    await settle();

    expect(api).toHaveBeenCalledTimes(1);
    expect(items.value).toEqual([]);
    expect(status.value).toBe('idle');
  });

  it('clears the list when the page is no longer entitled to read rules', async () => {
    const productId = ref<string | undefined>('p1');
    const active = ref(true);
    const { items, status } = mount(productId, active);
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1')], version: 1 });
    await settle();
    expect(items.value).toHaveLength(1);

    active.value = false;
    await settle();
    expect(items.value).toEqual([]);
    expect(status.value).toBe('idle');
  });

  it('keeps the problem code when the list cannot be read', async () => {
    const refusal = Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } });
    api.mockImplementationOnce(() => Promise.reject(refusal));
    const { status, code } = mount();
    await settle();
    expect(status.value).toBe('error');
    expect(code.value).toBe('API_UNREACHABLE');
  });

  it('keeps the loaded list ready while it reads it again after a change', async () => {
    const { items, status, actions } = mount();
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1')], version: 1 });
    await settle();
    expect(status.value).toBe('ready');

    api.mockImplementationOnce(() => Promise.resolve(undefined));
    const outcome = actions.disable('r1');
    await settle();
    expect(pending).toHaveLength(2);
    expect(status.value).toBe('ready');
    expect(items.value.map((item) => item.id)).toEqual(['r1']);

    pending[1]?.resolve({ items: [{ ...rule('r1', 'p1'), enabled: false }], version: 1 });
    await settle();
    await expect(outcome).resolves.toEqual({ ok: true });
    expect(status.value).toBe('ready');
    expect(items.value[0]?.enabled).toBe(false);
  });

  it('shows loading again when the product changes after a list was loaded', async () => {
    const productId = ref<string | undefined>('p1');
    const { status } = mount(productId);
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1')], version: 1 });
    await settle();

    productId.value = 'p2';
    await settle();
    expect(status.value).toBe('loading');
  });

  it('keeps the loaded list when reading it again fails', async () => {
    const { items, status, code, refresh } = mount();
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1')], version: 1 });
    await settle();

    api.mockImplementationOnce(() => Promise.reject(Object.assign(new Error('x'), { data: { data: { code: 'API_UNREACHABLE' } } })));
    await refresh();
    expect(status.value).toBe('ready');
    expect(code.value).toBe('API_UNREACHABLE');
    expect(items.value.map((item) => item.id)).toEqual(['r1']);
  });

  it('reads the list again after a change the API refused', async () => {
    const { items, actions } = mount();
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1'), rule('r2', 'p1')], version: 1 });
    await settle();

    const conflict = Object.assign(new Error('x'), { data: { data: { code: 'CONCURRENT_MODIFICATION' } } });
    api.mockImplementationOnce(() => Promise.reject(conflict));
    const outcome = actions.reorder(['r2', 'r1']);
    await settle();
    expect(pending).toHaveLength(2);
    expect(api).toHaveBeenLastCalledWith('/api/products/p1/automation-rules');

    pending[1]?.resolve({ items: [rule('r2', 'p1'), rule('r1', 'p1')], version: 2 });
    await settle();
    await expect(outcome).resolves.toEqual({ ok: false, code: 'CONCURRENT_MODIFICATION' });
    expect(items.value.map((item) => item.id)).toEqual(['r2', 'r1']);
  });

  it('creates a rule from the draft, reads the list again and returns the new id', async () => {
    const { items, actions } = mount();
    await settle();
    pending[0]?.resolve({ items: [], version: 1 });
    await settle();

    api.mockImplementationOnce(() => Promise.resolve({ id: 'r9' }));
    const draft = { ...emptyRuleDraft(), name: '  Urgentes  ', enabled: true };
    const outcome = actions.create(draft);
    await settle();
    expect(api).toHaveBeenNthCalledWith(2, '/api/products/p1/automation-rules', {
      method: 'POST',
      body: {
        name: 'Urgentes',
        trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
        conditions: { all: [], any: [] },
        actions: [{ type: 'SET_PRIORITY', priority: 'NORMAL' }],
        stopProcessing: false,
        enabled: true,
      },
    });
    expect(api).toHaveBeenLastCalledWith('/api/products/p1/automation-rules');

    pending[1]?.resolve({ items: [rule('r9', 'p1')], version: 2 });
    await expect(outcome).resolves.toEqual({ ok: true, id: 'r9' });
    expect(items.value.map((item) => item.id)).toEqual(['r9']);
  });

  it('updates a rule with the version it was read at and reads the list again', async () => {
    const { actions } = mount();
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1')], version: 1 });
    await settle();

    api.mockImplementationOnce(() => Promise.resolve(undefined));
    const outcome = actions.update('r1', { ...emptyRuleDraft(), name: 'Renamed', stopProcessing: true }, 3);
    await settle();
    expect(api).toHaveBeenNthCalledWith(2, '/api/products/p1/automation-rules/r1', {
      method: 'PUT',
      body: {
        name: 'Renamed',
        trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
        conditions: { all: [], any: [] },
        actions: [{ type: 'SET_PRIORITY', priority: 'NORMAL' }],
        stopProcessing: true,
        expectedVersion: 3,
      },
    });
    expect(pending).toHaveLength(2);

    pending[1]?.resolve({ items: [{ ...rule('r1', 'p1'), name: 'Renamed', version: 4 }], version: 1 });
    await expect(outcome).resolves.toEqual({ ok: true });
  });

  it('reorders with the order version of the list on screen and keeps the new version', async () => {
    const { items, orderVersion, actions } = mount();
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1'), rule('r2', 'p1')], version: 7 });
    await settle();

    api.mockImplementationOnce(() => Promise.resolve({ version: 8 }));
    const outcome = actions.reorder(['r2', 'r1']);
    await settle();
    expect(api).toHaveBeenNthCalledWith(2, '/api/products/p1/automation-rules/reorder', {
      method: 'POST',
      body: { ruleIds: ['r2', 'r1'], expectedVersion: 7 },
    });

    pending[1]?.resolve({ items: [rule('r2', 'p1'), rule('r1', 'p1')], version: 8 });
    await expect(outcome).resolves.toEqual({ ok: true });
    expect(items.value.map((item) => item.id)).toEqual(['r2', 'r1']);
    expect(orderVersion.value).toBe(8);
  });

  it.each([
    ['enable', (a: ReturnType<typeof useAutomationRules>['actions']) => a.enable('r1')],
    ['create', (a: ReturnType<typeof useAutomationRules>['actions']) => a.create(emptyRuleDraft())],
  ])('reads the list again after a refused %s', async (_, run) => {
    const { actions } = mount();
    await settle();
    pending[0]?.resolve({ items: [rule('r1', 'p1')], version: 1 });
    await settle();

    api.mockImplementationOnce(() => Promise.reject(Object.assign(new Error('x'), { data: { data: { code: 'AUTOMATION_RULE_NOT_FOUND' } } })));
    void run(actions);
    await settle();
    expect(pending).toHaveLength(2);
  });
});

// ADR-0144 §4: what the panel warns about before saving or turning on a rule; a check that fails is said, and blocks nothing.
describe('checking the status action of a rule', () => {
  const trigger = { type: 'EVENT', event: 'CUSTOMER_REPLIED' } as const;
  const conditions = { all: [{ field: 'STATUS', operator: 'IS', value: 'review' } as const], any: [] };
  const toProgress = { type: 'SET_STATUS', statusId: 'prog' } as const;
  const answering = (answer: () => Promise<unknown>) => {
    api.mockImplementation((url) => (/\/(status-check|trial)$/.test(url) ? answer() : Promise.resolve({ items: [], version: 0 })));
    return mount().actions;
  };

  it('asks with the trigger, the conditions and the one action on the status, and has no doubt when it works', async () => {
    const actions = answering(() => Promise.resolve({ works: true, reason: null }));
    expect(await actions.checkStatus({ trigger, conditions, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }, toProgress] })).toBeUndefined();
    expect(api).toHaveBeenCalledWith('/api/products/p1/automation-rules/status-check', { method: 'POST', body: { trigger, conditions, action: toProgress } });
  });

  it('answers why it does not work', async () => {
    const actions = answering(() => Promise.resolve({ works: false, reason: 'SEVERAL_TRANSITIONS' }));
    expect(await actions.checkStatus({ trigger, conditions, actions: [{ type: 'SET_STATUS_CATEGORY', category: 'OPEN' }] })).toBe('SEVERAL_TRANSITIONS');
  });

  it('says that it could not check', async () => {
    const actions = answering(() => Promise.reject(new Error('offline')));
    expect(await actions.checkStatus({ trigger, conditions, actions: [toProgress] })).toBe('CHECK_FAILED');
  });

  it('tries a rule on a ticket, sending only what decides what it does, and answers the code of a refusal (ADR-0148)', async () => {
    const trial = { applies: false };
    const rule = { trigger, conditions, actions: [toProgress] };
    const named = { ...rule, name: 'Sin guardar' };
    expect(await answering(() => Promise.resolve(trial)).tryRule('IBU-1', named)).toEqual({ ok: true, trial });
    expect(api).toHaveBeenCalledWith('/api/products/p1/automation-rules/trial', { method: 'POST', body: { ticketNumber: 'IBU-1', rule } });
    const refused = Object.assign(new Error('x'), { data: { data: { code: 'AUTOMATION_TRIAL_TICKET_NOT_FOUND' } } });
    expect(await answering(() => Promise.reject(refused)).tryRule('IBU-1', rule)).toEqual({ ok: false, code: 'AUTOMATION_TRIAL_TICKET_NOT_FOUND' });
  });

  // ADR-0149 §4: a rule by «Se deriva a un equipo» is tried with the team the escalation reached.
  it('sends the team a tried escalation reached, and nothing without one', async () => {
    const rule = { trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' } as const, conditions: { all: [], any: [] }, actions: [] };
    await answering(() => Promise.resolve({ applies: true })).tryRule('IBU-1', rule, 't1');
    expect(api).toHaveBeenLastCalledWith('/api/products/p1/automation-rules/trial', { method: 'POST', body: { ticketNumber: 'IBU-1', rule, escalationTeamId: 't1' } });
    await answering(() => Promise.resolve({ applies: true })).tryRule('IBU-1', rule, undefined);
    expect(api).toHaveBeenLastCalledWith('/api/products/p1/automation-rules/trial', { method: 'POST', body: { ticketNumber: 'IBU-1', rule } });
  });

  // ADR-0151 §4: a rule by «Se abre una solicitud interna» is tried with the product the request went to.
  it('sends the product a tried internal request went to, and nothing without one', async () => {
    const rule = { trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' } as const, conditions: { all: [], any: [] }, actions: [] };
    await answering(() => Promise.resolve({ applies: true })).tryRule('IBU-1', rule, undefined, 'p2');
    expect(api).toHaveBeenLastCalledWith('/api/products/p1/automation-rules/trial', { method: 'POST', body: { ticketNumber: 'IBU-1', rule, internalRequestProductId: 'p2' } });
    await answering(() => Promise.resolve({ applies: true })).tryRule('IBU-1', rule, undefined, undefined);
    expect(api).toHaveBeenLastCalledWith('/api/products/p1/automation-rules/trial', { method: 'POST', body: { ticketNumber: 'IBU-1', rule } });
  });

  // ADR-0154 §6: a rule by «Termina el ticket de origen» is tried with the state the origin ticket ended in.
  it('sends the state a tried origin ticket ended in, and nothing without one', async () => {
    const rule = { trigger: { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' } as const, conditions: { all: [], any: [] }, actions: [] };
    await answering(() => Promise.resolve({ applies: true })).tryRule('IBU-1', rule, undefined, undefined, 'CLOSED');
    expect(api).toHaveBeenLastCalledWith('/api/products/p1/automation-rules/trial', { method: 'POST', body: { ticketNumber: 'IBU-1', rule, originState: 'CLOSED' } });
    await answering(() => Promise.resolve({ applies: true })).tryRule('IBU-1', rule, undefined, undefined, undefined);
    expect(api).toHaveBeenLastCalledWith('/api/products/p1/automation-rules/trial', { method: 'POST', body: { ticketNumber: 'IBU-1', rule } });
  });

  it('asks nothing for a rule that changes no status', async () => {
    const actions = answering(() => Promise.reject(new Error('never')));
    expect(await actions.checkStatus({ trigger, conditions, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }] })).toBeUndefined();
    expect(api.mock.calls.filter(([url]) => url.endsWith('/status-check'))).toEqual([]);
  });
});
