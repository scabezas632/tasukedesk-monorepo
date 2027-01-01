import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import type { Result } from '../../../shared/kernel/result.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { InMemoryLinearConnectionRepository, InMemoryLinearProductLinkRepository, InMemoryLinearTicketIssueRepository } from '../../../../test/fakes/in-memory-linear.js';
import type { SealedSecret } from '../../../shared/application/secret-sealer.js';
import { LinearConnection } from '../../domain/linear-connection.js';
import { LinearProductLink } from '../../domain/linear-product-link.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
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
const ORIGIN = '00000000-0000-7000-8000-0000000000c0';
const previousIssue = { id: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b', identifier: 'INF-123', url: 'https://linear.app/acme/issue/INF-123' };

describe('the agents\' Linear issue of a ticket (ADR-0124 §2)', () => {
  let level: LinearTicketAccessLevel;
  let opened: Result<OpenedLinearIssue, OpenLinearIssueError>;
  let commands: OpenLinearIssueCommand[];
  let ticketIssues: InMemoryLinearTicketIssueRepository;
  let movedFrom: string | null;
  let frozen: boolean;
  const access = { accessOf: () => Promise.resolve(level), readingOf: () => Promise.resolve({ level, productId: PRODUCT, movedFromTicketId: movedFrom, ...(frozen ? { frozen: true as const } : {}) }) };
  const open = {
    execute: (command: OpenLinearIssueCommand) => {
      commands.push(command);
      return Promise.resolve(opened);
    },
  };

  beforeEach(() => {
    level = 'WORKS';
    movedFrom = null;
    frozen = false;
    opened = Ok({ created: true, issue });
    commands = [];
    ticketIssues = new InMemoryLinearTicketIssueRepository();
  });

  describe('RequestLinearIssue', () => {
    let logger: FakeAppLogger;
    beforeEach(() => {
      logger = new FakeAppLogger();
    });
    const request = () => new RequestLinearIssue({ access, open, ticketIssues, logger }).execute({ actor: agent, ticketId: TICKET });

    it('opens the issue as the agent who works the ticket, and says whether it created it', async () => {
      expect(expectOk(await request())).toEqual({ created: true, issue, previous: null });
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

    // Review t9a: POST answers `previous` from the reading it authorized with, never from a second full read of the ticket after creating.
    it('answers the detached issue of the ticket a move came from with the issue it opened', async () => {
      const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-27T12:00:00.000Z')), new FakeIdGenerator());
      const origin = expectOk(LinearTicketIssue.reserve({ ticketId: ORIGIN, productId: PRODUCT, linearIssueId: previousIssue.id, target: { workspaceId: 'org-1', teamId: 'team-1', projectId: null } }, contexts.create({ actor: agent })));
      expectOk(origin.markCreated(previousIssue, contexts.create({ actor: agent })));
      expectOk(origin.detach(contexts.create({ actor: agent })));
      expectOk(await ticketIssues.save(origin));
      movedFrom = ORIGIN;

      expect(expectOk(await request())).toStrictEqual({ created: true, issue, previous: { identifier: 'INF-123', url: 'https://linear.app/acme/issue/INF-123' } });
    });

    it('answers the issue it opened with no previous one, and logs it, when the origin\'s link cannot be read', async () => {
      movedFrom = ORIGIN;
      ticketIssues.findByTicket = () => Promise.reject(Object.assign(new Error('store unavailable: canary-1@example.test'), { name: 'MongoServerError' }));

      expect(expectOk(await request())).toStrictEqual({ created: true, issue, previous: null });
      expect(logger.warnings).toEqual([{ event: 'linear_previous_issue_not_read', fields: { ticketId: TICKET, errorName: 'MongoServerError' } }]);
      expect(commands).toEqual([{ actor: agent, ticketId: TICKET }]);
    });
  });

  describe('GetLinearTicketIssue', () => {
    const clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
    const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
    let links: InMemoryLinearProductLinkRepository;
    let connections: InMemoryLinearConnectionRepository;
    const read = () => new GetLinearTicketIssue({ access, ticketIssues, links, connections }).execute({ actor: agent, ticketId: TICKET });
    const connectTo = async (workspaceId: string): Promise<void> => {
      connections = new InMemoryLinearConnectionRepository();
      const sealed = (value: string) => value as SealedSecret;
      const tokens = { accessToken: sealed('a'), refreshToken: sealed('r'), accessExpiresAt: new Date('2026-11-28T12:00:00.000Z') };
      expectOk(await connections.save(expectOk(LinearConnection.connect({ workspace: { id: workspaceId, name: 'Acme', urlKey: 'acme' }, appActorId: 'app-1', tokens }, contexts.create({ actor: agent })))));
    };
    const linkProduct = async (workspaceId = 'org-1'): Promise<void> => {
      const settings = { workspaceId, team: { id: 'team-1', name: 'Engineering', key: 'ENG' }, project: null, commentMode: 'INTERNAL_NOTE' as const, content: { publicMessages: false, internalNotes: false }, statusesFromLinear: [], statusesToLinear: [] };
      expectOk(await links.save(expectOk(LinearProductLink.link(PRODUCT, settings, contexts.create({ actor: agent })))));
    };
    beforeEach(() => {
      links = new InMemoryLinearProductLinkRepository();
      connections = new InMemoryLinearConnectionRepository();
    });
    const reserve = async (ticketId = TICKET, linearIssueId = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d'): Promise<LinearTicketIssue> => {
      const reserved = expectOk(LinearTicketIssue.reserve({ ticketId, productId: PRODUCT, linearIssueId, target: { workspaceId: 'org-1', teamId: 'team-1', projectId: null } }, contexts.create({ actor: agent })));
      expectOk(await ticketIssues.save(reserved));
      return (await ticketIssues.findByTicket(ticketId)).unwrap();
    };
    /** The ticket a move came from, whose link the move detached: with its issue in Linear, or detached while still pending. */
    const movedAway = async (created: boolean): Promise<void> => {
      const origin = await reserve(ORIGIN, previousIssue.id);
      if (created) expectOk(origin.markCreated(previousIssue, contexts.create({ actor: agent })));
      expectOk(origin.detach(contexts.create({ actor: agent })));
      expectOk(await ticketIssues.save(origin));
      movedFrom = ORIGIN;
    };

    it('answers the issue of a ticket that has one, to whoever may read the ticket', async () => {
      const pending = await reserve();
      expectOk(pending.markCreated({ id: pending.linearIssueId, ...issue }, contexts.create({ actor: agent })));
      expectOk(await ticketIssues.save(pending));
      level = 'READS';

      expect(expectOk(await read())).toEqual({ linked: true, issue, previous: null, creatable: false });
    });

    it('answers no issue for a ticket without one, or whose issue is still being created', async () => {
      expect(expectOk(await read())).toEqual({ linked: false, issue: null, previous: null, creatable: false });
      await reserve();
      expect(expectOk(await read())).toEqual({ linked: false, issue: null, previous: null, creatable: false });
    });

    // User decision 2026-11-30: the ticket a move opened shows the issue its origin had, detached, and below it its own issue if any.
    it('answers the detached issue of the ticket a move came from as its previous issue, by its identifier and address only', async () => {
      await movedAway(true);
      expect(expectOk(await read())).toStrictEqual({ linked: false, issue: null, previous: { identifier: 'INF-123', url: 'https://linear.app/acme/issue/INF-123' }, creatable: false });

      const own = await reserve();
      expectOk(own.markCreated({ id: own.linearIssueId, ...issue }, contexts.create({ actor: agent })));
      expectOk(await ticketIssues.save(own));
      expect(expectOk(await read())).toStrictEqual({ linked: true, issue, previous: { identifier: 'INF-123', url: 'https://linear.app/acme/issue/INF-123' }, creatable: false });
    });

    it('answers no previous issue when the origin was detached before Linear had its issue, or the agent may not read the origin', async () => {
      await movedAway(false);
      expect(expectOk(await read()).previous).toBeNull();
      movedFrom = null; // the ticketing read names no origin the agent may not read
      expect(expectOk(await read()).previous).toBeNull();
    });

    // «Crear issue en Linear» is offered only while it can make an issue: the panel cannot read the product's link (its PRODUCT_ADMIN's).
    it('says an issue can be created only for a ticket without one whose product is linked to the connected workspace', async () => {
      await connectTo('org-1');
      expect(expectOk(await read()).creatable).toBe(false); // not linked
      await linkProduct();
      expect(expectOk(await read()).creatable).toBe(true);
      await reserve();
      expect(expectOk(await read()).creatable).toBe(true); // a pending one: asking again goes on with it
      await connectTo('org-2');
      expect(expectOk(await read()).creatable).toBe(false); // the link is of another workspace
    });

    it('offers no creation for a ticket moved away (its link detached), nor without a connection', async () => {
      await linkProduct();
      expect(expectOk(await read()).creatable).toBe(false); // no connection
      await connectTo('org-1');
      const own = await reserve();
      expectOk(own.detach(contexts.create({ actor: agent })));
      expectOk(await ticketIssues.save(own));
      expect(expectOk(await read()).creatable).toBe(false);
    });

    // Review t9b: a revoked connection cannot create the issue (OpenLinearIssue answers LINEAR_CONNECTION_REVOKED), so the panel must not offer it.
    it('offers no creation while the connection to the linked workspace is revoked', async () => {
      await connectTo('org-1');
      await linkProduct();
      expect(expectOk(await read()).creatable).toBe(true);
      const connection = (await connections.find()).unwrap();
      expect(connection.markRevoked(contexts.create({ actor: agent }))).toBe(true);
      expectOk(await connections.save(connection));

      expect(expectOk(await read()).creatable).toBe(false);
    });

    // ADR-0191 §5: nothing of it goes to Linear any more, so the panel does not offer it.
    it('offers no creation for a ticket whose data are frozen', async () => {
      await connectTo('org-1');
      await linkProduct();
      expect(expectOk(await read()).creatable).toBe(true);
      frozen = true;
      expect(expectOk(await read()).creatable).toBe(false);
    });

    it('answers not found to an agent who may not see the ticket', async () => {
      level = 'NONE';
      expectErr(await read(), TicketNotFoundError);
    });
  });
});
