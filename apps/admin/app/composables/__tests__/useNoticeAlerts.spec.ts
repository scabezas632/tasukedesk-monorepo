import { describe, expect, it, vi } from 'vitest';
import type { BellItem } from '../../utils/notifications';
import { noticeAlerts } from '../useNoticeAlerts';

const item = (id: string, kind = 'CUSTOMER_MESSAGE', read = false): BellItem => ({ id, kind, ticketNumber: 'IBU-1', productName: '', createdAt: '2026-11-07T10:00:00.000Z', read });

describe('the sound and pop-up of new notices (ADR-0102 §6.3)', () => {
  it('takes the first look as what is already there, and alerts only what arrives after it', async () => {
    let latest = [item('n1')];
    const alert = vi.fn();
    const alerts = noticeAlerts({ latest: () => Promise.resolve(latest), preferences: () => undefined, alert });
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
    const alerts = noticeAlerts({ latest: () => Promise.resolve(latest), preferences: () => prefs, alert });
    await alerts.check();
    latest = [item('n1', 'CUSTOMER_MESSAGE'), item('n2', 'TICKET_ASSIGNED'), item('n3', 'SLA_BREACHED')];
    await alerts.check();
    expect(alert).toHaveBeenCalledWith([item('n2', 'TICKET_ASSIGNED'), item('n3', 'SLA_BREACHED')]);
  });

  it('says nothing when everything new is silenced, or already read', async () => {
    let latest: BellItem[] = [];
    const alert = vi.fn();
    const alerts = noticeAlerts({ latest: () => Promise.resolve(latest), preferences: () => ({ CUSTOMER_MESSAGE: { PANEL: false } }), alert });
    await alerts.check();
    latest = [item('n1'), item('n2', 'ESCALATION_OPENED', true)];
    await alerts.check();
    expect(alert).not.toHaveBeenCalled();
  });

  it('never alerts the same notice twice, and a failed look changes nothing', async () => {
    let latest: BellItem[] = [];
    let fail = false;
    const alert = vi.fn();
    const alerts = noticeAlerts({ latest: async () => (fail ? Promise.reject(new Error('down')) : latest), preferences: () => undefined, alert });
    await alerts.check();
    latest = [item('n1')];
    await alerts.check();
    fail = true;
    await alerts.check();
    fail = false;
    await alerts.check();
    expect(alert).toHaveBeenCalledTimes(1);
  });
});
