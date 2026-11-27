import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { InMemoryLinearTicketIssueRepository } from '../../../../test/fakes/in-memory-linear.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { LinearTicketIssue } from '../../domain/linear-ticket-issue.js';
import { LinearIssueNotAllowedError, LinearProductNotLinkedError } from '../../domain/linear.errors.js';
import { GetLinearTicketIssue, RequestLinearIssue } from '../linear-ticket-issue-requests.js';
import type { OpenedLinearIssue, OpenLinearIssueCommand, OpenLinearIssueError } from '../open-linear-issue.js';
import type { LinearTicketAccessLevel } from '../ports/linear-ticket-access.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const issue = { identifier: 'ENG-7', url: 'https://linear.app/acme/issue/ENG-7' };

describe('the agents\' Linear issue of a ticket (ADR-0124 §2)', () => {
  let level: LinearTicketAccessLevel;
  let opened: Result<OpenedLinearIssue, OpenLinearIssueError>;
  let commands: OpenLinearIssueCommand[];
  let ticketIssues: InMemoryLinearTicketIssueRepository;
  const access = { accessOf: () => Promise.resolve(level) };
  const open = {
    execute: (command: OpenLinearIssueCommand) => {
      commands.push(command);
      return Promise.resolve(opened);
    },
  };

  beforeEach(() => {
    level = 'WORKS';
    opened = Ok({ created: true, issue });
    commands = [];
    ticketIssues = new InMemoryLinearTicketIssueRepository();
  });

  describe('RequestLinearIssue', () => {
    const request = () => new RequestLinearIssue({ access, open }).execute({ actor: agent, ticketId: TICKET });

    it('opens the issue as the agent who works the ticket, and says whether it created it', async () => {
      expect(expectOk(await request())).toEqual({ created: true, issue });
      expect(commands).toEqual([{ actor: agent, ticketId: TICKET }]);

      opened = Ok({ created: false, issue });
      expect(expectOk(await request()).created).toBe(false);
    });

    it('refuses an agent who only reads the ticket, and answers not found to one who may not see it, asking nothing', async () => {
      level = 'READS';
      expectErr(await request(), LinearIssueNotAllowedError);
      level = 'NONE';
      expectErr(await request(), TicketNotFoundError);
      expect(commands).toEqual([]);
    });

    it('passes on why the ticket cannot have an issue', async () => {
      opened = Err(new LinearProductNotLinkedError('NOT_LINKED'));
      expect(expectErr(await request(), LinearProductNotLinkedError).reason).toBe('NOT_LINKED');
    });
  });

  describe('GetLinearTicketIssue', () => {
    const clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    const read = () => new GetLinearTicketIssue({ access, ticketIssues }).execute({ actor: agent, ticketId: TICKET });
    const reserve = async (): Promise<LinearTicketIssue> => {
      const reserved = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', target: { workspaceId: 'org-1', teamId: 'team-1', projectId: null } }, contexts.create({ actor: agent })));
      expectOk(await ticketIssues.save(reserved));
      return (await ticketIssues.findByTicket(TICKET)).unwrap();
    };

    it('answers the issue of a ticket that has one, to whoever may read the ticket', async () => {
      const pending = await reserve();
      expectOk(pending.markCreated({ id: pending.linearIssueId, ...issue }, contexts.create({ actor: agent })));
      expectOk(await ticketIssues.save(pending));
      level = 'READS';

      expect(expectOk(await read())).toEqual({ linked: true, issue });
    });

    it('answers no issue for a ticket without one, or whose issue is still being created', async () => {
      expect(expectOk(await read())).toEqual({ linked: false, issue: null });
      await reserve();
      expect(expectOk(await read())).toEqual({ linked: false, issue: null });
    });

    it('answers not found to an agent who may not see the ticket', async () => {
      level = 'NONE';
      expectErr(await read(), TicketNotFoundError);
    });
  });
});
