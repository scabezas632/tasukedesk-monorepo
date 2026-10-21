import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryScheduler } from '../../../../../test/in-memory/in-memory-scheduler.js';
import { InMemorySlackHomeViewers } from '../../../../../test/in-memory/in-memory-slack-home-viewers.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { EventEnvelope } from '../../../../shared/application/event-envelope.js';
import { PermanentHandlerError } from '../../../../shared/application/permanent-handler-error.js';
import { SLACK_HOME_VIEW_RETENTION_MS } from '../../../application/ports/slack-home.js';
import { SLACK_HOME_REFRESH_DELAY_MS, SLACK_HOME_REFRESH_TASK } from '../../../application/slack-home-refresh.js';
import { SlackHomeRefresher } from '../slack-home-refresher.handler.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');
const id = (n: number): string => `00000000-0000-7000-8000-${n.toString(16).padStart(12, '0')}`;
const [ADA, GRACE, LINUS, MARGARET, KEN] = [id(0xa1), id(0xa2), id(0xa3), id(0xa4), id(0xa5)];
const [TICKET, OTHER_TICKET, PRODUCT, HELP_DESK, SPECIALISTS, BILLING, ESCALATION, REQUEST] = [id(0xc1), id(0xc2), id(0xd1), id(0xb1), id(0xb2), id(0xb3), id(0xe1), id(0xf1)];
const SLACK_USER = { [ADA]: 'U0ADA', [GRACE]: 'U0GRACE', [LINUS]: 'U0LINUS', [MARGARET]: 'U0MARGARET', [KEN]: 'U0KEN' } as Record<string, string>;

const envelope = (type: string, payload: Record<string, unknown>): EventEnvelope => ({
  id: id(0xfe), type, schemaVersion: 1, occurredAt: NOW, aggregateType: 'Ticket', aggregateId: TICKET, aggregateVersion: 2,
  tenantId: TEST_TENANT_ID, productId: PRODUCT, actor: { type: 'SYSTEM', id: 'test' }, correlationId: 'c', causationId: 'c', payload,
});
const ESC = { escalationId: ESCALATION, productId: PRODUCT, ticketIds: [TICKET] };

/** ADR-0074 §5: the facts that change someone's Home, each republishing it for whom it changed, if they opened it in the last 14 days. */
describe('SlackHomeRefresher', () => {
  let clock: FakeClock;
  let scheduler: InMemoryScheduler;
  let viewers: InMemorySlackHomeViewers;
  let connected: boolean;
  let refresher: SlackHomeRefresher;
  const assignees = new Map<string, string | null>([[TICKET, ADA], [OTHER_TICKET, null]]);
  const members = new Map<string, readonly string[]>([[HELP_DESK, [ADA, KEN]], [SPECIALISTS, [GRACE, LINUS]], [BILLING, [MARGARET]]]);

  beforeEach(async () => {
    clock = new FakeClock(NOW);
    scheduler = new InMemoryScheduler(new FakeIdGenerator());
    viewers = new InMemorySlackHomeViewers();
    for (const agentId of [ADA, GRACE, LINUS, MARGARET, KEN]) await viewers.opened(SLACK_USER[agentId] as string, agentId, NOW);
    connected = true;
    refresher = new SlackHomeRefresher({
      scheduler,
      connected: () => connected,
      audience: { assigneeOf: (ticketId) => Promise.resolve(assignees.get(ticketId) ?? null), membersOf: (teamId) => Promise.resolve(members.get(teamId) ?? []) },
      viewers,
      clock,
    });
  });

  const refreshed = (): string[] => scheduler.pending().map((task) => task.payload['slackUserId'] as string).sort();
  const at = (ms: number): Date => new Date(NOW.getTime() + ms);

  it('is its own idempotent consumer of the facts of ADR-0074 §5', () => {
    expect(refresher.consumer).toBe('slack-home');
    expect(refresher.eventTypes).toEqual(
      expect.arrayContaining([
        'ticketing.ticket-assigned', 'ticketing.ticket-unassigned', 'ticketing.ticket-status-changed', 'ticketing.sla-at-risk', 'ticketing.sla-breached',
        'escalations.escalation-opened', 'escalations.escalation-redirected', 'escalations.ticket-linked', 'escalations.ticket-unlinked', 'escalations.level-sla-at-risk', 'escalations.level-sla-breached', 'identity.agent-deactivated',
      ]),
    );
  });

  it.each([
    ['ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT, from: GRACE, to: ADA }, ['U0ADA', 'U0GRACE']],
    ['ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT, from: null, to: ADA }, ['U0ADA']],
    ['ticketing.ticket-unassigned', { ticketId: OTHER_TICKET, productId: PRODUCT, from: KEN }, ['U0KEN']],
    ['ticketing.ticket-status-changed', { ticketId: TICKET, productId: PRODUCT, fromStatusId: id(1), toStatusId: id(2), from: 'NEW', to: 'OPEN', workflowVersion: 1 }, ['U0ADA']],
    ['ticketing.sla-at-risk', { ticketId: TICKET, productId: PRODUCT, clock: 'FIRST_RESPONSE' }, ['U0ADA']],
    ['ticketing.sla-breached', { ticketId: TICKET, productId: PRODUCT, clock: 'RESOLUTION' }, ['U0ADA']],
    ['ticketing.sla-breached', { ticketId: OTHER_TICKET, productId: PRODUCT, clock: 'RESOLUTION' }, []],
    ['escalations.escalation-opened', { ...ESC, ownerTeamId: HELP_DESK, teamId: SPECIALISTS, level: 2 }, ['U0ADA', 'U0GRACE', 'U0LINUS']],
    ['escalations.escalation-taken', { ...ESC, teamId: SPECIALISTS, level: 2, agentId: GRACE }, ['U0ADA', 'U0GRACE', 'U0LINUS']],
    ['escalations.escalation-assigned', { ...ESC, teamId: SPECIALISTS, level: 2, agentId: LINUS, previousAgentId: MARGARET }, ['U0ADA', 'U0GRACE', 'U0LINUS', 'U0MARGARET']],
    ['escalations.information-requested', { ...ESC, ownerTeamId: HELP_DESK, teamId: SPECIALISTS, level: 2, requestId: REQUEST }, ['U0ADA', 'U0GRACE', 'U0LINUS']],
    ['escalations.escalation-redirected', { ...ESC, fromTeamId: SPECIALISTS, teamId: BILLING, level: 2, redirectCount: 1 }, ['U0ADA', 'U0GRACE', 'U0LINUS', 'U0MARGARET']],
    ['escalations.escalation-resolved', { ...ESC, teamId: SPECIALISTS, level: 2 }, ['U0ADA', 'U0GRACE', 'U0LINUS']],
    ['escalations.escalation-released', { ...ESC, teamId: SPECIALISTS, level: 2, agentId: GRACE, releasedBy: GRACE }, ['U0ADA', 'U0GRACE', 'U0LINUS']],
    ['escalations.ticket-linked', { escalationId: ESCALATION, productId: PRODUCT, ticketId: TICKET, windowKey: id(9), teamId: BILLING }, ['U0ADA', 'U0MARGARET']],
    ['escalations.ticket-unlinked', { escalationId: ESCALATION, productId: PRODUCT, ticketId: OTHER_TICKET, windowKey: id(9), teamId: BILLING }, ['U0MARGARET']],
    // ADR-0074 §5: the notices of a level target, for the members of the team of the current leg and the tickets' assignee.
    ['escalations.level-sla-at-risk', { ...ESC, teamId: SPECIALISTS, level: 2, clock: 'TAKE' }, ['U0ADA', 'U0GRACE', 'U0LINUS']],
    ['escalations.level-sla-breached', { ...ESC, ticketIds: [OTHER_TICKET], teamId: BILLING, level: 3, clock: 'RESOLVE' }, ['U0MARGARET']],
  ])('%s republishes the Home of whom it changed, 15 s later, one task per Slack user', async (type, payload, slackUsers) => {
    await refresher.handle(envelope(type, payload));

    expect(refreshed()).toEqual(slackUsers);
    for (const task of scheduler.pending()) {
      expect(task).toMatchObject({ type: SLACK_HOME_REFRESH_TASK, runAt: at(SLACK_HOME_REFRESH_DELAY_MS), dedupeKey: `slack-home:${task.payload['slackUserId'] as string}` });
      expect(Object.keys(task.payload)).toEqual(['slackUserId']); // nothing of the fact travels
    }
  });

  it('groups a burst of facts into one republication per Slack user', async () => {
    for (let n = 0; n < 10; n += 1) await refresher.handle(envelope('ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT, from: null, to: ADA }));

    expect(scheduler.pending()).toHaveLength(1);
  });

  it('costs nothing for an agent who did not open the Home in the last 14 days', async () => {
    viewers.entries.clear();
    await viewers.opened('U0ADA', ADA, new Date(NOW.getTime() - SLACK_HOME_VIEW_RETENTION_MS - 1));

    await refresher.handle(envelope('ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT, from: GRACE, to: ADA }));

    expect(scheduler.pending()).toEqual([]);
  });

  it('publishes the fixed view of a deactivated agent at once, replacing a republication that waits', async () => {
    await refresher.handle(envelope('ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT, from: null, to: ADA }));

    await refresher.handle(envelope('identity.agent-deactivated', { agentId: ADA }));

    expect(scheduler.pending().map(({ payload, runAt }) => ({ payload, runAt }))).toEqual([{ payload: { slackUserId: 'U0ADA' }, runAt: NOW }]);
  });

  it('schedules nothing without a Slack app (ADR-0037)', async () => {
    connected = false;

    await refresher.handle(envelope('ticketing.ticket-assigned', { ticketId: TICKET, productId: PRODUCT, from: GRACE, to: ADA }));

    expect(scheduler.pending()).toEqual([]);
  });

  it('fails for good on a payload that breaks its contract, never echoing it', async () => {
    await expect(refresher.handle(envelope('ticketing.ticket-assigned', { ticketId: TICKET, email: 'ana@example.com' }))).rejects.toBeInstanceOf(PermanentHandlerError);
  });
});
