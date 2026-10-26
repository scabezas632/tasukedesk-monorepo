import { describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import { SEND_SYSTEM_NOTICE_RETRY_POLICY } from '../../../application/send-system-notice.js';
import type { SendSystemNotice } from '../../../application/send-system-notice.js';
import { SEND_SYSTEM_NOTICE_TASK, systemNoticeTaskOf } from '../../../application/system-notice-task.js';
import type { OutboundSystemNotice } from '../../../application/ports/system-notice.channel.js';
import { NotConfiguredSystemNoticeChannel, SwitchableSupportAddressDirectory, SwitchableSystemNoticeChannel } from '../switchable-system-notices.js';
import { SendSystemNoticeTaskHandler } from '../send-system-notice.task-handler.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d9';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const ESCALATION = '00000000-0000-7000-8000-0000000000e1';

describe('SendSystemNoticeTaskHandler (the scheduler task of a notice)', () => {
  const run = (payload: Record<string, unknown>, attempt = 2) => ({ id: 't-1', type: SEND_SYSTEM_NOTICE_TASK, tenantId: TEST_TENANT_ID, payload, attempt, runAt: new Date() });

  it('runs SendSystemNotice for the ticket, the e-mail and the kind of the task, with the attempt and the notice policy', async () => {
    const execute = vi.fn().mockResolvedValue(TaskOutcome.completed());
    const handler = new SendSystemNoticeTaskHandler({ execute } as unknown as SendSystemNotice);
    expect([handler.type, handler.retry]).toEqual([SEND_SYSTEM_NOTICE_TASK, SEND_SYSTEM_NOTICE_RETRY_POLICY]);
    expect(await handler.handle(run({ ticketId: TICKET.toUpperCase(), messageId: MESSAGE, kind: 'NOT_SUPPORT' }))).toEqual({ kind: 'COMPLETED' });
    expect(execute).toHaveBeenCalledWith({ tenantId: TEST_TENANT_ID, ticketId: TICKET, messageId: MESSAGE, kind: 'NOT_SUPPORT', attempt: 2 });
  });

  it('runs the escalation notice of a window with its key and no e-mail (ADR-0053 §5)', async () => {
    const execute = vi.fn().mockResolvedValue(TaskOutcome.completed());
    const handler = new SendSystemNoticeTaskHandler({ execute } as unknown as SendSystemNotice);
    await handler.handle(run({ ticketId: TICKET, kind: 'ESCALATION_NOTICE', windowKey: ESCALATION.toUpperCase() }, 1));
    expect(execute).toHaveBeenCalledWith({ tenantId: TEST_TENANT_ID, ticketId: TICKET, windowKey: ESCALATION, kind: 'ESCALATION_NOTICE', attempt: 1 });
  });

  it('runs the notice of a rule with its rule and the key of its run, and no e-mail (ADR-0085 §3)', async () => {
    const execute = vi.fn().mockResolvedValue(TaskOutcome.completed());
    const handler = new SendSystemNoticeTaskHandler({ execute } as unknown as SendSystemNotice);
    await handler.handle(run({ ticketId: TICKET, kind: 'AUTOMATION_NOTICE', ruleId: ESCALATION.toUpperCase(), noticeKey: MESSAGE }, 1));
    expect(execute).toHaveBeenCalledWith({ tenantId: TEST_TENANT_ID, ticketId: TICKET, ruleId: ESCALATION, noticeKey: MESSAGE, kind: 'AUTOMATION_NOTICE', attempt: 1 });
  });

  it.each([
    [{}],
    [{ ticketId: TICKET, kind: 'AUTOMATION_NOTICE', ruleId: ESCALATION }],
    [{ ticketId: TICKET, kind: 'AUTOMATION_NOTICE', ruleId: ESCALATION, noticeKey: MESSAGE, template: 'Hola' }],
    [{ ticketId: TICKET, messageId: MESSAGE, kind: 'SURVEY' }],
    [{ ticketId: 'x', messageId: MESSAGE, kind: 'ACKNOWLEDGEMENT' }],
    [{ ticketId: TICKET, messageId: MESSAGE, kind: 'ACKNOWLEDGEMENT', text: 'hi' }],
    [{ ticketId: TICKET, kind: 'ACKNOWLEDGEMENT', windowKey: ESCALATION }],
    [{ ticketId: TICKET, messageId: MESSAGE, kind: 'ESCALATION_NOTICE' }],
    [{ ticketId: TICKET, kind: 'ESCALATION_NOTICE', windowKey: 'Tecnología' }],
    [{ ticketId: TICKET, kind: 'ESCALATION_NOTICE', windowKey: ESCALATION, teamId: TEAM }],
  ])(
    'fails for good a task whose payload is not ids and a known kind: %j',
    async (payload) => {
      const handler = new SendSystemNoticeTaskHandler({ execute: vi.fn() } as unknown as SendSystemNotice);
      await expect(handler.handle(run(payload))).rejects.toThrow(PermanentHandlerError);
    },
  );
});

describe('the switchable system notice adapters (until the e-mail context plugs in its own)', () => {
  const notice = { noticeId: MESSAGE } as unknown as OutboundSystemNotice;

  it('keeps a notice waiting without a channel, and hands it to the one plugged in', async () => {
    const clock = new FakeClock(new Date('2026-10-12T12:00:00.000Z'));
    const channel = new SwitchableSystemNoticeChannel(new NotConfiguredSystemNoticeChannel(clock));
    expect(await channel.deliver(notice)).toEqual({ kind: 'UNAVAILABLE', until: new Date('2026-10-12T12:01:00.000Z') });
    channel.use({ deliver: () => Promise.resolve({ kind: 'SENT' }) });
    expect(await channel.deliver(notice)).toEqual({ kind: 'SENT' });
  });

  it('knows no mailbox address until the e-mail context plugs its directory in', async () => {
    const addresses = new SwitchableSupportAddressDirectory();
    expect(await addresses.isMailboxAddress('soporte@acme.example.com')).toBe(false);
    addresses.use({ isMailboxAddress: (address) => Promise.resolve(address === 'soporte@acme.example.com') });
    expect(await addresses.isMailboxAddress('soporte@acme.example.com')).toBe(true);
  });
});

describe('the scheduler tasks of the notices', () => {
  it('schedules an acknowledgement or a NOT_SUPPORT notice once per ticket and kind', () => {
    expect(systemNoticeTaskOf({ ticketId: TICKET, messageId: MESSAGE, kind: 'ACKNOWLEDGEMENT' }, new Date('2026-10-12T12:00:00.000Z')).dedupeKey).toBe(`${SEND_SYSTEM_NOTICE_TASK}:ACKNOWLEDGEMENT:${TICKET}`);
  });
});
