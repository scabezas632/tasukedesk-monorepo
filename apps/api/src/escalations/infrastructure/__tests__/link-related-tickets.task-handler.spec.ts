import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { PermanentHandlerError } from '../../../shared/application/permanent-handler-error.js';
import type { ScheduledTaskRun } from '../../../shared/application/scheduled-task-handler.js';
import { LINK_RELATED_TICKETS_TASK } from '../../application/link-related-tickets.js';
import type { LinkRelatedTickets, LinkRelatedTicketsCommand } from '../../application/link-related-tickets.js';
import { LinkRelatedTicketsTaskHandler } from '../link-related-tickets.task-handler.js';

const ESCALATION = '00000000-0000-7000-8000-0000000000e1';
const TICKET = '00000000-0000-7000-8000-0000000000b1';
const AGENT = '00000000-0000-7000-8000-00000000a001';

const runOf = (payload: Record<string, unknown>): ScheduledTaskRun => ({ id: 'task-1', type: LINK_RELATED_TICKETS_TASK, tenantId: TEST_TENANT_ID, payload, attempt: 1, runAt: new Date(0) });

describe('LinkRelatedTicketsTaskHandler (ADR-0076 §2)', () => {
  const handlerWith = () => {
    const commands: LinkRelatedTicketsCommand[] = [];
    const useCase = { execute: (command: LinkRelatedTicketsCommand) => (commands.push(command), Promise.resolve({ linked: 0, skipped: [] })) } as unknown as LinkRelatedTickets;
    return { handler: new LinkRelatedTicketsTaskHandler(useCase), commands };
  };

  it('runs the link of the related tickets in the tenant of the task, with canonical ids, and completes', async () => {
    const { handler, commands } = handlerWith();
    expect(handler.type).toBe(LINK_RELATED_TICKETS_TASK);
    expect(await handler.handle(runOf({ escalationId: ESCALATION.toUpperCase(), ticketId: TICKET, agentId: AGENT }))).toEqual({ kind: 'COMPLETED' });
    expect(commands).toEqual([{ tenantId: TEST_TENANT_ID, escalationId: ESCALATION, ticketId: TICKET, agentId: AGENT }]);
  });

  it.each([
    ['a missing agent', { escalationId: ESCALATION, ticketId: TICKET }],
    ['a value that is not an id', { escalationId: ESCALATION, ticketId: 'IBU-1042', agentId: AGENT }],
    ['an extra key', { escalationId: ESCALATION, ticketId: TICKET, agentId: AGENT, email: 'jane@example.test' }],
  ])('fails for good, without echoing it, on a payload with %s', async (_, payload) => {
    const { handler, commands } = handlerWith();
    const failure = await handler.handle(runOf(payload)).catch((error: unknown) => error);
    expect(failure).toBeInstanceOf(PermanentHandlerError);
    expect(String((failure as Error).message)).not.toContain('jane@example.test');
    expect(commands).toEqual([]);
  });
});
