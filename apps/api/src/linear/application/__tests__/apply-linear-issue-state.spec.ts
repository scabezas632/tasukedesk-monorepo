import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import {
  FakeLinearAccessTokens,
  FakeLinearAgentDirectory,
  FakeLinearComments,
  FakeLinearTicketStatuses,
  FakeLinearTicketTransitions,
  FakeLinearUsers,
  InMemoryLinearConnectionRepository,
  InMemoryLinearIssueStateChanges,
  InMemoryLinearProductLinkRepository,
  InMemoryLinearTicketIssueRepository,
} from '../../../../test/fakes/in-memory-linear.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { SealedSecret } from '../../../shared/application/secret-sealer.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import { LinearConnection } from '../../domain/linear-connection.js';
import { LinearProductLink } from '../../domain/linear-product-link.js';
import type { LinearProductLinkSettings } from '../../domain/linear-product-link.js';
import { LinearTicketIssue } from '../../domain/linear-ticket-issue.js';
import { LinearConnectionRevokedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../domain/linear.errors.js';
import { ApplyLinearIssueState } from '../apply-linear-issue-state.js';
import { LINEAR_COPY } from '../linear-copy.js';
import type { LinearChangeActor, LinearIssueChange } from '../linear-webhook-events.js';
import type { LinearAgentActor } from '../ports/linear-ticket-writer.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const OTHER_WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e60';
const ISSUE = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const OPEN = '00000000-0000-7000-8000-0000000000b1';
const SOLVED = '00000000-0000-7000-8000-0000000000b2';
const IN_PROGRESS = '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e02';
const DONE = '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e03';
const BACKLOG = '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e05';
const GRACE = '5c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f';
const GRACE_EMAIL = 'grace@acme.example.com';
const UPDATED_AT = '2026-11-29T12:00:00.000Z';
const CHANGED_AT = '2026-11-29T12:00:00.500Z';
const ada: LinearAgentActor = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };

const change = (override: Partial<LinearIssueChange> = {}): LinearIssueChange => ({
  kind: 'ISSUE',
  action: 'update',
  issueId: ISSUE,
  teamId: 'team-1',
  stateId: DONE,
  stateType: 'completed',
  previousStateId: IN_PROGRESS,
  updatedAt: UPDATED_AT,
  changedAt: CHANGED_AT,
  actor: { kind: 'USER', userId: GRACE },
  ...override,
});

/** ADR-0124 §6 with ADR-0126: a change of an issue's state made in Linear moves its ticket through Tasuke's own rules, once, or is answered once. */
describe('ApplyLinearIssueState', () => {
  const clock = new FakeClock(new Date('2026-11-29T12:00:05.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  let connections: InMemoryLinearConnectionRepository;
  let links: InMemoryLinearProductLinkRepository;
  let ticketIssues: InMemoryLinearTicketIssueRepository;
  let tickets: FakeLinearTicketStatuses;
  let changes: InMemoryLinearIssueStateChanges;
  let tokens: FakeLinearAccessTokens;
  let users: FakeLinearUsers;
  let agents: FakeLinearAgentDirectory;
  let transitions: FakeLinearTicketTransitions;
  let comments: FakeLinearComments;
  let connectionId: string;

  const useCase = () =>
    new ApplyLinearIssueState({
      accessTokens: tokens,
      connections,
      links,
      ticketIssues,
      tickets,
      changes,
      users,
      agents,
      transitions,
      comments,
      unitOfWork: new InMemoryUnitOfWork(),
      clock,
      derivedId: (purpose, key) => `${purpose}:${key}`,
    });
  const receive = (issueChange: LinearIssueChange = change(), workspaceId = WORKSPACE, deliveryId = 'd-1') => useCase().execute({ tenantId: TEST_TENANT_ID, workspaceId, deliveryId, change: issueChange });
  const settings = (override: Partial<LinearProductLinkSettings> = {}): LinearProductLinkSettings => ({
    workspaceId: WORKSPACE,
    team: { id: 'team-1', name: 'Engineering', key: 'ENG' },
    project: null,
    commentMode: 'INTERNAL_NOTE',
    content: { publicMessages: false, internalNotes: false },
    statusesFromLinear: [
      { linearStateId: IN_PROGRESS, statusId: OPEN },
      { linearStateId: DONE, statusId: SOLVED },
    ],
    statusesToLinear: [],
    ...override,
  });
  const link = async (override: Partial<LinearProductLinkSettings> = {}): Promise<void> => {
    links = new InMemoryLinearProductLinkRepository();
    expectOk(await links.save(expectOk(LinearProductLink.link(PRODUCT, settings(override), system()))));
  };
  const issue = async (state: 'PENDING' | 'CREATED' | 'DETACHED' = 'CREATED', workspaceId = WORKSPACE): Promise<void> => {
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    const reserved = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE, target: { workspaceId, teamId: 'team-1', projectId: null } }, system()));
    if (state !== 'PENDING') expectOk(reserved.markCreated({ id: ISSUE, identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, system()));
    if (state === 'DETACHED') expectOk(reserved.detach(system()));
    expectOk(await ticketIssues.save(reserved));
  };
  const connect = async (workspaceId = WORKSPACE): Promise<void> => {
    connections = new InMemoryLinearConnectionRepository();
    const sealed = (value: string) => value as SealedSecret;
    const connection = expectOk(
      LinearConnection.connect({ workspace: { id: workspaceId, name: 'Acme', urlKey: 'acme' }, appActorId: 'app-user-1', tokens: { accessToken: sealed('a'), refreshToken: sealed('r'), accessExpiresAt: new Date('2026-11-30T12:00:00.000Z') } }, system()),
    );
    expectOk(await connections.save(connection));
    connectionId = connection.id;
  };
  const integration = () => ({ type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'LINEAR', productId: PRODUCT, connectionId });
  const keyOf = (updatedAt = UPDATED_AT) => `${ISSUE}|${updatedAt}|${DONE}`;
  const nothingDone = (): void => {
    expect(transitions.transitions).toEqual([]);
    expect(transitions.notes).toEqual([]);
    expect(comments.comments).toEqual([]);
    expect(changes.all()).toEqual([]);
  };

  beforeEach(async () => {
    tickets = new FakeLinearTicketStatuses().with({ ticketId: TICKET, productId: PRODUCT, statusId: OPEN });
    changes = new InMemoryLinearIssueStateChanges();
    tokens = new FakeLinearAccessTokens();
    users = new FakeLinearUsers();
    users.users.set(GRACE, { id: GRACE, email: GRACE_EMAIL, app: false });
    agents = new FakeLinearAgentDirectory().with(GRACE_EMAIL, ada);
    transitions = new FakeLinearTicketTransitions();
    comments = new FakeLinearComments();
    await connect();
    await link();
    await issue();
  });

  describe('a change by a person of Linear (golden rule 3)', () => {
    it('moves the ticket to the status the product maps the new state to, as the agent that person is, and records it once', async () => {
      expect(expectOk(await receive())).toEqual({ kind: 'APPLIED', toStatusId: SOLVED, by: 'AGENT' });

      expect(transitions.transitions).toEqual([{ actor: ada, ticketId: TICKET, toStatusId: SOLVED, correlationId: 'd-1' }]);
      expect(agents.asked).toEqual([GRACE_EMAIL]);
      expect(changes.all()).toEqual([{ key: keyOf(), ticketId: TICKET, linearIssueId: ISSUE, linearStateId: DONE, outcome: 'APPLIED', recordedAt: clock.now() }]);
    });

    it('never applies a change twice, whatever delivery brings it again (a replay included)', async () => {
      expectOk(await receive());
      tickets.with({ ticketId: TICKET, productId: PRODUCT, statusId: OPEN }); // moved back in Tasuke since

      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'ALREADY_HANDLED' });
      expect(transitions.transitions).toHaveLength(1);
    });

    // The `Linear-Delivery` header is not signed and a replay carries a new one: the key is made of signed fields only, which a replay reproduces.
    it('keys a change Linear sent without its update time by when it happened and the states it moved between, so a replay under a new delivery does nothing', async () => {
      expectOk(await receive(change({ updatedAt: null }), WORKSPACE, 'd-1'));
      tickets.with({ ticketId: TICKET, productId: PRODUCT, statusId: OPEN }); // moved back in Tasuke since

      expect(expectOk(await receive(change({ updatedAt: null }), WORKSPACE, 'd-2'))).toEqual({ kind: 'SKIPPED', reason: 'ALREADY_HANDLED' });
      expect(transitions.transitions).toHaveLength(1);
      expect(changes.all().map((record) => record.key)).toEqual([`${ISSUE}|at:${CHANGED_AT}|from:${IN_PROGRESS}|${DONE}`]);
    });

    // t8a: the same two states, moved between again later (reopened in Linear and done again), is a new change, not a replay of the first.
    it('acts on a genuine repeat of the same move when Linear sent no update time, because it happened at another moment', async () => {
      expectOk(await receive(change({ updatedAt: null, changedAt: '2026-11-29T12:00:00.000Z' }), WORKSPACE, 'd-1'));
      tickets.with({ ticketId: TICKET, productId: PRODUCT, statusId: OPEN }); // reopened since

      expect(expectOk(await receive(change({ updatedAt: null, changedAt: '2026-11-29T13:00:00.000Z' }), WORKSPACE, 'd-2'))).toEqual({ kind: 'APPLIED', toStatusId: SOLVED, by: 'AGENT' });
      expect(transitions.transitions).toHaveLength(2);
    });

    it('keeps the key of a change stored before its moment was read (no update time, no moment): the states it moved between', async () => {
      expectOk(await receive(change({ updatedAt: null, changedAt: null })));
      expect(changes.all().map((record) => record.key)).toEqual([`${ISSUE}|from:${IN_PROGRESS}|${DONE}`]);
    });

    it.each([
      ['a person with no active agent account', (): void => void agents],
      ['a user Linear no longer has', (): void => void users.users.clear()],
    ])('changes nothing for %s, and leaves one comment on the issue, recorded so it never loops', async (_, arrange) => {
      agents = new FakeLinearAgentDirectory();
      arrange();

      expect(expectOk(await receive())).toEqual({ kind: 'AUTHOR_UNMAPPED' });
      expect(transitions.transitions).toEqual([]);
      expect(comments.comments).toEqual([{ id: `NOTICE:${keyOf()}`, issueId: ISSUE, body: LINEAR_COPY.stateChangeUnmapped }]);
      expect(changes.all()).toEqual([expect.objectContaining({ key: keyOf(), outcome: 'AUTHOR_UNMAPPED' })]);

      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'ALREADY_HANDLED' });
      expect(comments.comments).toHaveLength(1);
    });

    it('finds the comment an earlier try posted before its answer was lost, instead of posting a second', async () => {
      agents = new FakeLinearAgentDirectory();
      comments.loseNextCreateAnswer = true;

      expect(expectErr(await receive(), LinearUnavailableError)).toBeInstanceOf(LinearUnavailableError);
      expect(changes.all()).toEqual([]);
      expect(expectOk(await receive())).toEqual({ kind: 'AUTHOR_UNMAPPED' });
      expect(comments.comments).toHaveLength(1);
    });

    // Linear answers a create with an id it already has as an error: the comment is read back before that answer is believed.
    it('reads the comment back when Linear answers its create unexpectedly, and records the change once it finds it, posting no second', async () => {
      agents = new FakeLinearAgentDirectory();
      comments.forced.find.push({ kind: 'OK', value: null }); // the first look missed the comment an earlier try had posted
      comments.comments.push({ id: `NOTICE:${keyOf()}`, issueId: ISSUE, body: LINEAR_COPY.stateChangeUnmapped });
      comments.forced.create.push({ kind: 'UNEXPECTED' });

      expect(expectOk(await receive())).toEqual({ kind: 'AUTHOR_UNMAPPED' });
      expect(comments.calls).toEqual(['find', 'create', 'find']);
      expect(comments.comments).toHaveLength(1);
      expect(changes.all()).toEqual([expect.objectContaining({ key: keyOf(), outcome: 'AUTHOR_UNMAPPED' })]);
    });

    it('answers an unexpected response, recording nothing, when the comment Linear answered unexpectedly is not there either', async () => {
      agents = new FakeLinearAgentDirectory();
      comments.forced.create.push({ kind: 'UNEXPECTED' });

      expectErr(await receive(), LinearUnexpectedResponseError);
      expect(comments.calls).toEqual(['find', 'create', 'find']);
      nothingDone();
    });

    it('answers a person without a Linear account (an external user) the same way, without asking Linear who they are', async () => {
      expect(expectOk(await receive(change({ actor: { kind: 'EXTERNAL_USER' } })))).toEqual({ kind: 'AUTHOR_UNMAPPED' });
      expect(users.calls).toBe(0);
      expect(transitions.transitions).toEqual([]);
    });

    it('answers Linear unavailable when it cannot say who the user is, changing nothing', async () => {
      users.forced = { kind: 'UNAVAILABLE' };

      expectErr(await receive(), LinearUnavailableError);
      nothingDone();
    });
  });

  // ADR-0126: no person behind the change (an app, an integration, an automation of Linear): the integration's actor applies it, built from the connection
  // and the product's link, never from the webhook.
  describe('a change with no person behind it', () => {
    it.each<[string, LinearChangeActor]>([
      ['an OAuth client or an integration', { kind: 'APP' }],
      ['an automation of Linear (no actor)', { kind: 'NONE' }],
    ])('moves the ticket as the integration\'s actor for %s, asking Linear nothing about a person', async (_, actor) => {
      expect(expectOk(await receive(change({ actor })))).toEqual({ kind: 'APPLIED', toStatusId: SOLVED, by: 'INTEGRATION' });
      expect(transitions.transitions).toEqual([{ actor: integration(), ticketId: TICKET, toStatusId: SOLVED, correlationId: 'd-1' }]);
      expect(users.calls).toBe(0);
    });

    it('moves it as the integration\'s actor for an app\'s user of the workspace, whatever address it has', async () => {
      users.users.set(GRACE, { id: GRACE, email: GRACE_EMAIL, app: true });

      expect(expectOk(await receive())).toEqual({ kind: 'APPLIED', toStatusId: SOLVED, by: 'INTEGRATION' });
      expect(agents.asked).toEqual([]);
    });

    it('changes nothing for an actor of a kind Tasuke does not know', async () => {
      expect(expectOk(await receive(change({ actor: { kind: 'UNKNOWN' } })))).toEqual({ kind: 'SKIPPED', reason: 'UNKNOWN_ACTOR' });
      nothingDone();
    });
  });

  // Tasuke's rules win (ADR-0124 §6): the ticket stays, and one internal note by «Linear» says why.
  describe('a change Tasuke refuses', () => {
    it.each([
      ['open escalations (golden rule 6)', 'OPEN_ESCALATIONS' as const, LINEAR_COPY.stateChangeRefusedOpenEscalations],
      ['any other refusal of the flow', 'NOT_ALLOWED' as const, LINEAR_COPY.stateChangeRefusedNotAllowed],
    ])('leaves the ticket as it is for %s, with one internal note of the integration, once per change', async (_, refusal, body) => {
      transitions.refuse.transition.push(refusal);

      expect(expectOk(await receive())).toEqual({ kind: 'REFUSED', reason: refusal });
      expect(transitions.transitions).toEqual([]);
      expect(transitions.notes).toEqual([{ actor: integration(), ticketId: TICKET, noteId: `NOTE:${keyOf()}`, body, correlationId: 'd-1' }]);
      expect(changes.all()).toEqual([expect.objectContaining({ key: keyOf(), outcome: 'REFUSED' })]);

      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'ALREADY_HANDLED' });
      expect(transitions.notes).toHaveLength(1);
    });

    it('records the refusal without a note when the ticket takes no note any more (closed)', async () => {
      transitions.refuse.transition.push('NOT_ALLOWED');
      transitions.refuse.note.push('NOT_ALLOWED');

      expect(expectOk(await receive())).toEqual({ kind: 'REFUSED', reason: 'NOT_ALLOWED' });
      expect(changes.all()).toEqual([expect.objectContaining({ outcome: 'REFUSED' })]);
    });

    it('answers a conflict when the ticket changed meanwhile, recording nothing, for the task to try again', async () => {
      transitions.refuse.transition.push('CONFLICT');
      expectErr(await receive(), ConcurrencyError);
      transitions.refuse.transition.push('NOT_ALLOWED');
      transitions.refuse.note.push('CONFLICT');
      expectErr(await receive(), ConcurrencyError);

      nothingDone();
    });

    it('answers a conflict when a concurrent run recorded the change first', async () => {
      const racing = new InMemoryLinearIssueStateChanges();
      racing.record = () => Promise.resolve(Err(new ConcurrencyError('LinearIssueStateChange', keyOf())));
      changes = racing;

      expectErr(await receive(), ConcurrencyError);
    });
  });

  describe('what it never acts on', () => {
    it('never moves a ticket for a change of the issue it had before it moved to another product (ADR-0124 §8)', async () => {
      await issue('DETACHED');

      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
      nothingDone();
    });

    it.each<[string, Partial<LinearIssueChange>]>([
      ['a creation', { action: 'create' }],
      ['a removal', { action: 'remove' }],
      ['an update of anything but the state', { previousStateId: null }],
      ['an update that left the state where it was', { previousStateId: DONE }],
    ])('does nothing for %s', async (_, override) => {
      expect(expectOk(await receive(change(override)))).toEqual({ kind: 'SKIPPED', reason: 'NOT_A_STATE_CHANGE' });
      nothingDone();
    });

    it('does nothing for an issue of no ticket, or one still being created', async () => {
      expect(expectOk(await receive(change({ issueId: 'another-issue' })))).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
      await issue('PENDING');
      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
      nothingDone();
    });

    it.each([
      ['the delivery', async (): Promise<string> => Promise.resolve(OTHER_WORKSPACE)],
      ['the issue', async (): Promise<string> => (await issue('CREATED', OTHER_WORKSPACE), WORKSPACE)],
      ['the product\'s link', async (): Promise<string> => (await link({ workspaceId: OTHER_WORKSPACE }), WORKSPACE)],
      [
        'the connection',
        async (): Promise<string> => {
          await connect(OTHER_WORKSPACE);
          tokens.answer = Ok({ accessToken: 'access-1', appActorId: 'app-user-1', workspaceId: OTHER_WORKSPACE });
          return WORKSPACE;
        },
      ],
    ])('does nothing when only %s is of another workspace', async (_, arrange) => {
      const workspaceId = await arrange();

      expect(expectOk(await receive(change(), workspaceId))).toEqual({ kind: 'SKIPPED', reason: 'WORKSPACE_MISMATCH' });
      nothingDone();
    });

    it('does nothing once the product is no longer linked, or the ticket moved to another product', async () => {
      tickets.with({ ticketId: TICKET, productId: OTHER_PRODUCT, statusId: OPEN });
      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'NOT_LINKED' });
      tickets.with({ ticketId: TICKET, productId: PRODUCT, statusId: OPEN });
      links = new InMemoryLinearProductLinkRepository();
      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'NOT_LINKED' });
      nothingDone();
    });

    it('answers the connection revoked as the access tokens say, changing nothing', async () => {
      tokens.answer = Err(new LinearConnectionRevokedError());

      expectErr(await receive(), LinearConnectionRevokedError);
      nothingDone();
    });

    it('does nothing for a ticket out of its workflow (triage, discarded) or gone', async () => {
      tickets.with({ ticketId: TICKET, productId: PRODUCT, statusId: null });
      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'NOT_IN_WORKFLOW' });
      tickets.tickets.clear();
      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
      nothingDone();
    });

    it('does nothing for a state without a row in the product\'s table (golden rule 5: the catalog decides, never Linear)', async () => {
      expect(expectOk(await receive(change({ stateId: BACKLOG })))).toEqual({ kind: 'SKIPPED', reason: 'NOT_MAPPED' });
      nothingDone();
    });

    it('does nothing when the ticket is in that status already (the echo of a change Tasuke pushed, two states meaning one status)', async () => {
      tickets.with({ ticketId: TICKET, productId: PRODUCT, statusId: SOLVED });

      expect(expectOk(await receive())).toEqual({ kind: 'SKIPPED', reason: 'ALREADY_THERE' });
      nothingDone();
    });

    it('does nothing for a change of the app itself', async () => {
      expect(expectOk(await receive(change({ actor: { kind: 'USER', userId: 'app-user-1' } })))).toEqual({ kind: 'SKIPPED', reason: 'OWN_CHANGE' });
      nothingDone();
    });
  });
});
