import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeNotifiedTickets } from '../../../../test/fakes/fake-notified-tickets.js';
import { InMemoryAgentNotifications } from '../../../../test/in-memory/in-memory-agent-notifications.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { AutomationAgentNoticeCommand } from '../../../automations/application/ports/automation-agent.notifier.js';
import type { EscalationTeam, EscalationTeamDirectory } from '../../../escalations/application/ports/escalation-team.directory.js';
import type { AgentProductAccessQuery } from '../../../products/application/ports/agent-product-access.query.js';
import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { NotificationPolicy } from '../../application/notification.policy.js';
import { NotifyAgents } from '../../application/notify-agents.js';
import { NotificationsAutomationAgentNotifier, trialAutomationAgentNotifier } from '../automation-agent.notifier.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000e1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000e2';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const BILLING = '00000000-0000-7000-8000-0000000000b2';
const FOREIGN = '00000000-0000-7000-8000-0000000000b3';
const ADA = '00000000-0000-7000-8000-0000000000a1';
const SAM = '00000000-0000-7000-8000-0000000000a2';
const GONE = '00000000-0000-7000-8000-0000000000a3';
const TICKET = '00000000-0000-7000-8000-0000000000f1';
const RULE = '00000000-0000-7000-8000-0000000000d9';
const EVENT = '00000000-0000-7000-8000-0000000000c1';

class FakeTeams implements EscalationTeamDirectory {
  private readonly teams = new Map<string, EscalationTeam>([
    [HELP_DESK, { id: HELP_DESK, productId: PRODUCT, level: 1, memberIds: [ADA, SAM] }],
    [BILLING, { id: BILLING, productId: PRODUCT, level: 2, memberIds: [SAM] }],
    [FOREIGN, { id: FOREIGN, productId: OTHER_PRODUCT, level: 1, memberIds: [GONE] }],
  ]);
  find(teamId: string): Promise<Option<EscalationTeam>> {
    const team = this.teams.get(teamId);
    return Promise.resolve(team === undefined ? None : Some(team));
  }
}

class FakeAccess implements AgentProductAccessQuery {
  roleIn(agentId: string, productId: string): Promise<Option<ProductRole>> {
    return Promise.resolve(productId === PRODUCT && [ADA, SAM].includes(agentId) ? Some('AGENT') : None);
  }
}

describe('NotificationsAutomationAgentNotifier (ADR-0085 §3: the notice of a rule to agents)', () => {
  let store: InMemoryAgentNotifications;
  let notifier: NotificationsAutomationAgentNotifier;
  const command = (overrides: Partial<AutomationAgentNoticeCommand> = {}): AutomationAgentNoticeCommand => ({
    actor: { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: RULE },
    ticketId: TICKET,
    recipients: { kind: 'ASSIGNEE' },
    assigneeId: ADA,
    ownerTeamId: HELP_DESK,
    ruleName: 'Urgentes',
    text: 'Revisar hoy',
    triggerEventId: EVENT,
    ...overrides,
  });
  const told = () => store.all().map((notice) => notice.recipientId).sort();

  beforeEach(() => {
    store = new InMemoryAgentNotifications();
    const tickets = new FakeNotifiedTickets();
    tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: ADA });
    const notify = new NotifyAgents({ notifications: store, tickets, policy: new NotificationPolicy(), clock: new FakeClock(), ids: new FakeIdGenerator() });
    notifier = new NotificationsAutomationAgentNotifier(notify, new FakeTeams(), new FakeAccess());
  });

  it('tells the assignee, and nobody when the ticket has none', async () => {
    expect(await notifier.notify(command())).toEqual({ outcome: 'DONE' });
    expect(told()).toEqual([ADA]);
    expect(store.all()[0]).toMatchObject({ kind: 'AUTOMATION_NOTICE', automation: { ruleId: RULE, ruleName: 'Urgentes', text: 'Revisar hoy' } });
    store = new InMemoryAgentNotifications();
    expect(await new NotificationsAutomationAgentNotifier(new NotifyAgents({ notifications: store, tickets: new FakeNotifiedTickets(), policy: new NotificationPolicy(), clock: new FakeClock(), ids: new FakeIdGenerator() }), new FakeTeams(), new FakeAccess()).notify(command({ assigneeId: null }))).toEqual({ outcome: 'UNCHANGED' });
  });

  it('tells the members of the ticket\'s owner team, whichever it is now, and of a named team of the product', async () => {
    await notifier.notify(command({ recipients: { kind: 'OWNER_TEAM' } }));
    expect(told()).toEqual([ADA, SAM]);
  });

  it('tells nobody of a team of another product, nor a named agent without a role in the product', async () => {
    expect(await notifier.notify(command({ recipients: { kind: 'TEAM', teamId: FOREIGN } }))).toEqual({ outcome: 'UNCHANGED' });
    await notifier.notify(command({ recipients: { kind: 'AGENTS', agentIds: [SAM, GONE] } }));
    expect(told()).toEqual([SAM]);
  });

  it('keeps one notice per recipient for the rule and the event, whatever runs again', async () => {
    await notifier.notify(command({ recipients: { kind: 'TEAM', teamId: BILLING } }));
    await notifier.notify(command({ recipients: { kind: 'TEAM', teamId: BILLING } }));
    expect(told()).toEqual([SAM]);
  });

  // ADR-0148 §5: the trial of a rule.
  it('answers in a trial whether somebody would be told, by the same recipients, and needs no store to tell nobody', async () => {
    const tickets = new FakeNotifiedTickets();
    tickets.add({ id: TICKET, number: 'IBU-7', productId: PRODUCT, ownerTeamId: HELP_DESK, assigneeId: ADA });
    const trial = trialAutomationAgentNotifier({ tickets, policy: new NotificationPolicy(), clock: new FakeClock(), ids: new FakeIdGenerator() }, new FakeTeams(), new FakeAccess());
    expect(await trial.notify(command())).toEqual({ outcome: 'DONE' });
    expect(await trial.notify(command({ recipients: { kind: 'OWNER_TEAM' } }))).toEqual({ outcome: 'DONE' });
    expect(await trial.notify(command({ assigneeId: null }))).toEqual({ outcome: 'UNCHANGED' });
    expect(await trial.notify(command({ recipients: { kind: 'AGENTS', agentIds: [GONE] } }))).toEqual({ outcome: 'UNCHANGED' });
    expect(told()).toEqual([]);
  });
});
