import { afterEach, describe, expect, it, vi } from 'vitest';
import { ref } from 'vue';
import type { AccountNotice } from '@tasuke/sdk';
import '../../test-support/setup';
import { setDisplayTimeZone } from '../../utils/format';
import type { BellItem } from '../../utils/notifications';
import { toasts } from '../../utils/toasts';
import { noticeAlerts, useNoticeAlerts } from '../useNoticeAlerts';

vi.mock('../useAgentPreferences', () => ({ useAgentPreferences: () => ({ preferences: ref({}) }) }));

const item = (id: string, kind = 'CUSTOMER_MESSAGE', read = false): BellItem => ({ id, kind, ticketNumber: 'IBU-1', productName: '', createdAt: '2026-11-07T10:00:00.000Z', read });

describe('the sound and pop-up of new notices (ADR-0102 §6.3)', () => {
  it('takes the first look as what is already there, and alerts only what arrives after it', async () => {
    let latest = [item('n1')];
    const alert = vi.fn();
    const alerts = noticeAlerts({ sources: [() => Promise.resolve(latest)], preferences: () => undefined, alert });
    await alerts.check();
    expect(alert).not.toHaveBeenCalled();
    latest = [item('n2'), item('n1')];
    await alerts.check();
    expect(alert).toHaveBeenCalledWith([item('n2')]);
  });

  it('leaves out the kinds the agent silenced on PANEL, but never SLA_BREACHED or TICKET_ASSIGNED', async () => {
    let latest: BellItem[] = [];
    const alert = vi.fn();
    const prefs = { CUSTOMER_MESSAGE: { PANEL: false }, TICKET_ASSIGNED: { PANEL: false } };
    const alerts = noticeAlerts({ sources: [() => Promise.resolve(latest)], preferences: () => prefs, alert });
    await alerts.check();
    latest = [item('n1', 'CUSTOMER_MESSAGE'), item('n2', 'TICKET_ASSIGNED'), item('n3', 'SLA_BREACHED')];
    await alerts.check();
    expect(alert).toHaveBeenCalledWith([item('n2', 'TICKET_ASSIGNED'), item('n3', 'SLA_BREACHED')]);
  });

  it('says nothing when everything new is silenced, or already read', async () => {
    let latest: BellItem[] = [];
    const alert = vi.fn();
    const alerts = noticeAlerts({ sources: [() => Promise.resolve(latest)], preferences: () => ({ CUSTOMER_MESSAGE: { PANEL: false } }), alert });
    await alerts.check();
    latest = [item('n1'), item('n2', 'ESCALATION_OPENED', true)];
    await alerts.check();
    expect(alert).not.toHaveBeenCalled();
  });

  it('never alerts the same notice twice, and a failed look changes nothing', async () => {
    let latest: BellItem[] = [];
    let fail = false;
    const alert = vi.fn();
    const alerts = noticeAlerts({ sources: [async () => (fail ? Promise.reject(new Error('down')) : latest)], preferences: () => undefined, alert });
    await alerts.check();
    latest = [item('n1')];
    await alerts.check();
    fail = true;
    await alerts.check();
    fail = false;
    await alerts.check();
    expect(alert).toHaveBeenCalledTimes(1);
  });

  it('reads each list on its own: one that fails never keeps the other from alerting, and its first answer later is not news', async () => {
    let tickets: BellItem[] = [item('t1')];
    let accountDown = true;
    const account: BellItem[] = [item('a1', 'AGENT_RENAMED')];
    const alert = vi.fn();
    const alerts = noticeAlerts({
      sources: [() => Promise.resolve(tickets), async () => (accountDown ? Promise.reject(new Error('down')) : account)],
      preferences: () => undefined,
      alert,
    });
    await alerts.check();
    tickets = [item('t2'), item('t1')];
    await alerts.check();
    expect(alert).toHaveBeenLastCalledWith([item('t2')]);
    accountDown = false;
    await alerts.check();
    expect(alert).toHaveBeenCalledTimes(1);
    account.unshift(item('a2', 'AGENT_RENAMED'));
    await alerts.check();
    expect(alert).toHaveBeenLastCalledWith([item('a2', 'AGENT_RENAMED')]);
  });
});

describe('the pop-up of a new notice', () => {
  const since = '2026-12-27T09:12:00.000Z';
  const drafted = (id: string): AccountNotice => ({
    ...{ id, kind: 'INCIDENT_DRAFTED', createdAt: since, readAt: null },
    incident: { bulletinId: 'b1', components: { names: ['Ingreso', 'App Onsite'], more: 0 }, groups: { names: ['iBuilder'], more: 0 }, since },
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    setDisplayTimeZone(undefined);
    toasts.value = [];
  });

  /** What pops up when these arrive after the first look. */
  async function poppedUp(arriving: readonly AccountNotice[]) {
    vi.useFakeTimers({ now: Date.parse('2026-12-27T09:13:00.000Z') });
    setDisplayTimeZone('UTC');
    let mine: readonly AccountNotice[] = [];
    vi.stubGlobal('useApi', () => (path: string) => Promise.resolve({ items: path === '/api/me/account-notices' ? mine : [], nextCursor: null, unreadCount: 0 }));
    vi.stubGlobal('useWorkspace', () => ({ productList: ref([]) }));
    const alerts = useNoticeAlerts({ name: () => 'Ada', providers: () => [] });
    await alerts.check();
    mine = arriving;
    await alerts.check();
    return toasts.value.map(({ kind, title, message }) => ({ kind, title, message }));
  }

  it('says where a possible incident is and since when', async () => {
    expect(await poppedUp([drafted('a1')])).toEqual([{ kind: 'info', title: 'Posible incidente en iBuilder', message: 'Ingreso y App Onsite, desde las 09:12. Revisa el borrador.' }]);
  });

  it('counts them when several arrive at once', async () => {
    expect(await poppedUp([drafted('a1'), drafted('a2')])).toEqual([{ kind: 'info', title: undefined, message: 'Tienes 2 avisos nuevos' }]);
  });
});
