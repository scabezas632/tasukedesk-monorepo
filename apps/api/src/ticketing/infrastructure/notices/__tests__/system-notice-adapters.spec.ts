import { describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { TaskOutcome } from '../../../../shared/application/scheduled-task-handler.js';
import { SEND_SYSTEM_NOTICE_RETRY_POLICY } from '../../../application/send-system-notice.js';
import type { SendSystemNotice } from '../../../application/send-system-notice.js';
import { escalationNoticeTaskOf, SEND_SYSTEM_NOTICE_TASK, systemNoticeTaskOf } from '../../../application/system-notice-task.js';
import type { OutboundSystemNotice } from '../../../application/ports/system-notice.channel.js';
import { NotConfiguredSystemNoticeChannel, SwitchableSupportAddressDirectory, SwitchableSystemNoticeChannel } from '../switchable-system-notices.js';
import { SendSystemNoticeTaskHandler } from '../send-system-notice.task-handler.js';
import { TicketOpenedAcknowledgementHandler } from '../ticket-opened-acknowledgement.handler.js';

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const MESSAGE = '00000000-0000-7000-8000-0000000000d9';
const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const ESCALATION = '00000000-0000-7000-8000-0000000000e1';

const opened = (overrides: Record<string, unknown> = {}): EventEnvelope => ({
  id: 'e-1',
  type: 'ticketing.ticket-opened',
  schemaVersion: 1,
  occurredAt: new Date('2026-10-12T12:00:00.000Z'),
  aggregateType: 'Ticket',
  aggregateId: TICKET,
  aggregateVersion: 1,
  tenantId: TEST_TENANT_ID,
  productId: PRODUCT,
  actor: { type: 'SYSTEM', id: 'email-intake' },
  correlationId: 'c-1',
  causationId: 'c-1',
  payload: {
    ticketId: TICKET, productId: PRODUCT, ownerTeamId: TEAM, statusId: STATUS, workflowVersion: 1, priority: 'NORMAL', source: 'EMAIL', contactId: CONTACT, topicId: null, messageId: MESSAGE,
    originKind: null, originTicketId: null, originMessageId: null, ...overrides,
  },
});

describe('TicketOpenedAcknowledgementHandler (ADR-0050 §5: TicketOpened from the outbox triggers the acknowledgement)', () => {
  const handlerWith = () => {
    const scheduler = new InMemoryScheduler(new FakeIdGenerator());
    return { scheduler, handler: new TicketOpenedAcknowledgementHandler(scheduler) };
  };

  it('schedules the acknowledgement of a new e-mail ticket of a product, at the instant of the event', async () => {
    const { scheduler, handler } = handlerWith();
    expect(handler.eventTypes).toEqual(['ticketing.ticket-opened']);
    await handler.handle(opened());
    expect(scheduler.tasks.map((task) => [task.type, task.payload, task.runAt])).toEqual([[SEND_SYSTEM_NOTICE_TASK, { ticketId: TICKET, messageId: MESSAGE, kind: 'ACKNOWLEDGEMENT' }, new Date('2026-10-12T12:00:00.000Z')]]);
  });

  it('counts the follow-up of a CLOSED ticket as a new ticket (ADR-0050 §4.1)', async () => {
    const { scheduler, handler } = handlerWith();
    await handler.handle(opened({ originKind: 'FOLLOW_UP', originTicketId: '00000000-0000-7000-8000-0000000000a2' }));
    expect(scheduler.tasks).toHaveLength(1);
  });

  it.each([
    ['a widget ticket', { source: 'WEB' }],
    ['an API ticket', { source: 'API' }],
    ['a ticket in triage', { productId: null, ownerTeamId: null, statusId: null, workflowVersion: null }],
    ['a split, which the customer did not send', { originKind: 'SPLIT', originTicketId: '00000000-0000-7000-8000-0000000000a2', originMessageId: MESSAGE }],
  ])('schedules nothing for %s', async (_, overrides) => {
    const { scheduler, handler } = handlerWith();
    await handler.handle(opened(overrides));
    expect(scheduler.tasks).toEqual([]);
  });

  it('fails for good an event that breaks its contract, never echoing it', async () => {
    const { handler } = handlerWith();
    await expect(handler.handle(opened({ ticketId: 'jane@example.org' }))).rejects.toThrow(PermanentHandlerError);
  });
});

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

  it('schedules the escalation notice 5 minutes after the window opens, once per window (ADR-0053 §4.3, §4.5)', () => {
    const task = escalationNoticeTaskOf({ ticketId: TICKET, windowKey: ESCALATION }, new Date('2026-10-12T12:00:00.000Z'));
    expect(task).toEqual({
      type: SEND_SYSTEM_NOTICE_TASK,
      payload: { ticketId: TICKET, kind: 'ESCALATION_NOTICE', windowKey: ESCALATION },
      runAt: new Date('2026-10-12T12:05:00.000Z'),
      dedupeKey: `${SEND_SYSTEM_NOTICE_TASK}:ESCALATION_NOTICE:${TICKET}:${ESCALATION}`,
    });
  });
});
