import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { FakeOpenEscalationsReader, FakeStatusDirectory, FakeWorkflowDirectory, slaKeeper } from '../../../../../test/fakes/fake-ticketing-ports.js';
import { InMemoryTicketDependencyRepository } from '../../../../../test/in-memory/in-memory-ticket-dependency.repository.js';
import { InMemoryTicketRepository } from '../../../../../test/in-memory/in-memory-ticket.repository.js';
import { InMemoryUnitOfWork } from '../../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectOk } from '../../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { statusActionObstacle } from '../../../../automations/domain/automation-status-flow.js';
import type { AutomationFlow } from '../../../../automations/domain/automation-status-flow.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import { MoveTicketToCategory } from '../../../application/move-ticket-to-category.js';
import { MoveTicketToStatus } from '../../../application/move-ticket-to-status.js';
import { TicketAccessPolicy } from '../../../application/ticket-access.policy.js';
import { TransitionTicket } from '../../../application/transition-ticket.js';
import { Ticket } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const ORIGIN = '00000000-0000-7000-8000-000000000100';
const OPEN = ['00000000-0000-7000-8000-000000000101', '00000000-0000-7000-8000-000000000102', '00000000-0000-7000-8000-000000000103'] as const;
const rule: ActorRef = { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: '00000000-0000-7000-8000-0000000000f1' };

/** What the step from the origin to each of the three OPEN statuses is: there is none, anyone can take it, or it asks for a role. */
type Step = 'none' | 'free' | 'asks';
const STEPS: readonly Step[] = ['none', 'free', 'asks'];
const FLOWS = STEPS.flatMap((a) => STEPS.flatMap((b) => STEPS.map((c): readonly Step[] => [a, b, c])));
/** The code the engine refuses with, for each reason the panel gives (ADR-0144 §2, §4). */
const REFUSALS = {
  exact: { NO_TRANSITION: 'INVALID_TRANSITION', TRANSITION_HAS_CONDITIONS: 'TRANSITION_NOT_ALLOWED', SEVERAL_TRANSITIONS: undefined },
  category: { NO_TRANSITION: 'NO_TRANSITION_TO_CATEGORY', TRANSITION_HAS_CONDITIONS: 'TRANSITION_NOT_ALLOWED', SEVERAL_TRANSITIONS: 'SEVERAL_TRANSITIONS_TO_CATEGORY' },
} as const;

/**
 * The warnings of the panel (ADR-0144 §3) come from a criterion that reads the flow; the rule itself runs through the use cases of a ticket. This ties both: over every flow with up to
 * three steps into a category, the criterion says that an action works exactly when running it changes the ticket, and gives the reason the engine refuses with.
 */
describe('the criterion of the warnings against the engine that runs the rules', () => {
  it.each(FLOWS)('agrees on a flow whose steps into the category are %s, %s and %s', async (...steps) => {
    const statuses = new FakeStatusDirectory();
    const workflows = new FakeWorkflowDirectory();
    const tickets = new InMemoryTicketRepository();
    const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-06-01T12:00:00.000Z')), new FakeIdGenerator());
    statuses.set(PRODUCT, ORIGIN, StatusCategory.ON_HOLD);
    OPEN.forEach((id, index) => {
      statuses.set(PRODUCT, id, StatusCategory.OPEN);
      if (steps[index] === 'none') return;
      workflows.add({
        productId: PRODUCT,
        version: 1,
        from: ORIGIN,
        to: id,
        toCategory: StatusCategory.OPEN,
        conditions: { minimumRole: steps[index] === 'asks' ? 'SUPERVISOR' : null, assigneeOnly: false, teamIds: [] },
      });
    });
    const access = new TicketAccessPolicy();
    const transition = new TransitionTicket(tickets, workflows, new FakeOpenEscalationsReader(), access, new InMemoryUnitOfWork(), contexts, slaKeeper(), new InMemoryTicketDependencyRepository());
    const toStatus = new MoveTicketToStatus({ tickets, access, transition });
    const toCategory = new MoveTicketToCategory({ tickets, statuses, workflows, access, transition });

    const flow: AutomationFlow = {
      statuses: [{ statusId: ORIGIN, category: StatusCategory.ON_HOLD }, ...OPEN.map((statusId) => ({ statusId, category: StatusCategory.OPEN }))],
      startStatusId: ORIGIN,
      transitions: OPEN.flatMap((toStatusId, index) => (steps[index] === 'none' ? [] : [{ fromStatusId: ORIGIN, toStatusId, asksWhoMoves: steps[index] === 'asks' }])),
    };
    const scope = { trigger: { type: 'EVENT', event: 'CUSTOMER_REPLIED' }, conditions: { all: [{ field: 'STATUS', operator: 'IS', value: ORIGIN }], any: [] } } as const;

    let sequence = 0;
    const onHold = async (): Promise<string> => {
      sequence += 1;
      const at = new Date('2026-05-01T10:00:00.000Z');
      const ticket = expectOk(
        Ticket.import(
          {
            number: expectOk(TicketNumber.of('IBU', sequence)),
            productId: PRODUCT,
            ownerTeamId: TEAM,
            status: { statusId: ORIGIN, statusCategory: StatusCategory.ON_HOLD },
            workflowVersion: 1,
            importedFrom: 'ZENDESK',
            externalId: String(sequence),
            contactId: CONTACT,
            contact: { displayName: 'Jane', email: 'jane@example.org', companyId: null },
            firstMessageBody: 'Hello',
            messageCount: 1,
            createdAt: at,
            statusChangedAt: at,
            lastMessageAt: at,
          },
          contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'import' } }),
        ),
      );
      expectOk(await tickets.save(ticket));
      return ticket.id;
    };
    const ran = (result: { outcome: string; refusal?: { code: string } }): string | undefined => (result.outcome === 'CHANGED' ? undefined : (result.refusal?.code ?? result.outcome));

    for (const statusId of OPEN) {
      const obstacle = statusActionObstacle(flow, { ...scope, action: { type: 'SET_STATUS', statusId } });
      expect(ran(await toStatus.execute({ actor: rule, ticketId: await onHold(), toStatusId: statusId }))).toBe(obstacle === undefined ? undefined : REFUSALS.exact[obstacle]);
    }
    const obstacle = statusActionObstacle(flow, { ...scope, action: { type: 'SET_STATUS_CATEGORY', category: StatusCategory.OPEN } });
    expect(ran(await toCategory.execute({ actor: rule, ticketId: await onHold(), category: StatusCategory.OPEN }))).toBe(obstacle === undefined ? undefined : REFUSALS.category[obstacle]);
  });
});
