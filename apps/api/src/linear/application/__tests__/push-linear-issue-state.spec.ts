import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import {
  FakeLinearAccessTokens,
  FakeLinearIssueStates,
  FakeLinearTicketStatuses,
  InMemoryLinearProductLinkRepository,
  InMemoryLinearTicketIssueRepository,
} from '../../../../test/fakes/in-memory-linear.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import { LinearProductLink } from '../../domain/linear-product-link.js';
import type { LinearProductLinkSettings } from '../../domain/linear-product-link.js';
import { LinearTicketIssue } from '../../domain/linear-ticket-issue.js';
import { LinearConnectionRevokedError, LinearNotConnectedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../domain/linear.errors.js';
import { PushLinearIssueState } from '../push-linear-issue-state.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000a2';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const OTHER_WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e60';
const ISSUE = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const OPEN = '00000000-0000-7000-8000-0000000000b1';
const SOLVED = '00000000-0000-7000-8000-0000000000b2';
const UNMAPPED = '00000000-0000-7000-8000-0000000000b3';
const IN_PROGRESS = '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e02';
const DONE = '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e03';
const CANCELED = '9c0d1e2f-3a4b-4c5d-8e6f-7a8b9c0d1e04';

/** Done and Canceled both mean solved in Tasuke; solved means Done in Linear: the table of the two directions need not be symmetric. */
const settings = (override: Partial<LinearProductLinkSettings> = {}): LinearProductLinkSettings => ({
  workspaceId: WORKSPACE,
  team: { id: 'team-1', name: 'Engineering', key: 'ENG' },
  project: null,
  commentMode: 'INTERNAL_NOTE',
  content: { publicMessages: false, internalNotes: false },
  statusesFromLinear: [
    { linearStateId: IN_PROGRESS, statusId: OPEN },
    { linearStateId: DONE, statusId: SOLVED },
    { linearStateId: CANCELED, statusId: SOLVED },
  ],
  statusesToLinear: [
    { statusId: OPEN, linearStateId: IN_PROGRESS },
    { statusId: SOLVED, linearStateId: DONE },
  ],
  ...override,
});

/** ADR-0124 §6: a ticket's status pushed to its Linear issue, through the product's table, only when the issue does not already stand for it. */
describe('PushLinearIssueState', () => {
  const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-issue-state' };
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-11-29T12:00:00.000Z')), new FakeIdGenerator());
  let links: InMemoryLinearProductLinkRepository;
  let ticketIssues: InMemoryLinearTicketIssueRepository;
  let tickets: FakeLinearTicketStatuses;
  let states: FakeLinearIssueStates;
  let tokens: FakeLinearAccessTokens;

  const push = () =>
    new PushLinearIssueState({ accessTokens: tokens, links, ticketIssues, tickets, states, clock: new FakeClock(new Date('2026-11-29T12:00:00.000Z')) }).execute({ tenantId: TEST_TENANT_ID, ticketId: TICKET });
  const link = async (override: Partial<LinearProductLinkSettings> = {}): Promise<void> => {
    links = new InMemoryLinearProductLinkRepository();
    expectOk(await links.save(expectOk(LinearProductLink.link(PRODUCT, settings(override), contexts.create({ actor: system })))));
  };
  const issue = async (state: 'PENDING' | 'CREATED' | 'DETACHED' = 'CREATED', productId = PRODUCT, workspaceId = WORKSPACE): Promise<void> => {
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    const reserved = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId, linearIssueId: ISSUE, target: { workspaceId, teamId: 'team-1', projectId: null } }, contexts.create({ actor: system })));
    if (state !== 'PENDING') expectOk(reserved.markCreated({ id: ISSUE, identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, contexts.create({ actor: system })));
    if (state === 'DETACHED') expectOk(reserved.detach(contexts.create({ actor: system })));
    expectOk(await ticketIssues.save(reserved));
  };
  const ticketIn = (statusId: string | null, productId: string | null = PRODUCT): void => {
    tickets = new FakeLinearTicketStatuses().with({ ticketId: TICKET, productId, statusId });
  };

  beforeEach(async () => {
    tokens = new FakeLinearAccessTokens();
    states = new FakeLinearIssueStates();
    states.states.set(ISSUE, IN_PROGRESS);
    ticketIn(SOLVED);
    await link();
    await issue();
  });

  it('moves the issue to the state the product maps the ticket\'s status to', async () => {
    expect(expectOk(await push())).toEqual({ kind: 'MOVED', linearStateId: DONE });
    expect(states.moves).toEqual([{ issueId: ISSUE, stateId: DONE }]);
  });

  it('pushes the status the ticket is in NOW, whatever status an older event named: a later move wins', async () => {
    ticketIn(OPEN);
    states.states.set(ISSUE, DONE);

    expect(expectOk(await push())).toEqual({ kind: 'MOVED', linearStateId: IN_PROGRESS });
  });

  it('does nothing for a status without a row in the table: it does not sync', async () => {
    ticketIn(UNMAPPED);

    expect(expectOk(await push())).toEqual({ kind: 'SKIPPED', reason: 'NOT_MAPPED' });
    expect(states.calls).toEqual([]);
  });

  it('asks nothing more of Linear when the issue is in that state already (a retry after a lost answer, or the same change made in both)', async () => {
    states.states.set(ISSUE, DONE);

    expect(expectOk(await push())).toEqual({ kind: 'SKIPPED', reason: 'ALREADY_THERE' });
    expect(states.calls).toEqual(['state']);
  });

  it('never pushes back a change that came from Linear: the issue\'s state already means the ticket\'s status in the product\'s table (loop prevention)', async () => {
    states.states.set(ISSUE, CANCELED); // moved to Canceled in Linear, which Tasuke applied as SOLVED; SOLVED maps to Done, which would undo it

    expect(expectOk(await push())).toEqual({ kind: 'SKIPPED', reason: 'ISSUE_AGREES' });
    expect(states.moves).toEqual([]);
  });

  it.each([
    ['a ticket that does not exist', () => (tickets = new FakeLinearTicketStatuses()), 'NO_TICKET'],
    ['a ticket out of the workflow (triage, discarded)', () => ticketIn(null), 'NOT_IN_WORKFLOW'],
    ['a ticket moved to another product (its issue is in the old product\'s team)', () => ticketIn(SOLVED, OTHER_PRODUCT), 'NOT_LINKED'],
  ] as const)('does nothing for %s', async (_, arrange, reason) => {
    arrange();

    expect(expectOk(await push())).toEqual({ kind: 'SKIPPED', reason });
    expect(states.calls).toEqual([]);
  });

  it('does nothing for a ticket without a created issue, nor for a product no longer linked', async () => {
    await issue('PENDING');
    expect(expectOk(await push())).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    expect(expectOk(await push())).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
    await issue();
    links = new InMemoryLinearProductLinkRepository();
    expect(expectOk(await push())).toEqual({ kind: 'SKIPPED', reason: 'NOT_LINKED' });
    expect(states.calls).toEqual([]);
  });

  it('never moves the issue of a ticket moved to another product (ADR-0124 §8): the sync with it ended', async () => {
    await issue('DETACHED');

    expect(expectOk(await push())).toEqual({ kind: 'SKIPPED', reason: 'NO_ISSUE' });
    expect(states.calls).toEqual([]);
  });

  it('does nothing for an issue of another product than the ticket\'s now', async () => {
    await issue('CREATED', OTHER_PRODUCT);

    expect(expectOk(await push())).toEqual({ kind: 'SKIPPED', reason: 'NOT_LINKED' });
  });

  it.each([
    ['the link', async (): Promise<void> => link({ workspaceId: OTHER_WORKSPACE })],
    ['the issue', async (): Promise<void> => issue('CREATED', PRODUCT, OTHER_WORKSPACE)],
    [
      'the connection',
      (): Promise<void> => {
        tokens.answer = Ok({ accessToken: 'access-1', appActorId: 'app-user-1', workspaceId: OTHER_WORKSPACE });
        return Promise.resolve();
      },
    ],
  ])('does nothing when only %s is of another workspace, asking Linear nothing', async (_, otherWorkspace) => {
    await otherWorkspace();

    expect(expectOk(await push())).toEqual({ kind: 'SKIPPED', reason: 'WORKSPACE_MISMATCH' });
    expect(states.calls).toEqual([]);
  });

  it('skips a ticket id that is not a UUID without reading the ticket or asking Linear', async () => {
    expect(expectOk(await new PushLinearIssueState({ accessTokens: tokens, links, ticketIssues, tickets, states, clock: new FakeClock(new Date()) }).execute({ tenantId: TEST_TENANT_ID, ticketId: 'not-a-uuid' }))).toEqual({ kind: 'SKIPPED', reason: 'NO_TICKET' });
    expect(tokens.asked).toEqual([]);
    expect(states.calls).toEqual([]);
  });

  it('does nothing for an issue Linear no longer has', async () => {
    states.states.clear();

    expect(expectOk(await push())).toEqual({ kind: 'SKIPPED', reason: 'ISSUE_GONE' });
    expect(states.moves).toEqual([]);
  });

  it('answers the connection gone or revoked as the access tokens say, asking Linear nothing', async () => {
    tokens.answer = Err(new LinearNotConnectedError());
    expectErr(await push(), LinearNotConnectedError);
    tokens.answer = Err(new LinearConnectionRevokedError());
    expectErr(await push(), LinearConnectionRevokedError);
    expect(states.calls).toEqual([]);
  });

  it('answers Linear\'s failures for the task to decide: unavailable or rate limited, refused, an answer it does not read', async () => {
    const at = new Date('2026-11-29T12:05:00.000Z');
    states.forced.state.push({ kind: 'RATE_LIMITED', retryAt: at });
    expect(expectErr(await push(), LinearUnavailableError)).toMatchObject({ retryAt: at, rateLimited: true });
    states.forced.move.push({ kind: 'UNAVAILABLE' });
    expectErr(await push(), LinearUnavailableError);
    states.forced.move.push({ kind: 'REJECTED' });
    expectErr(await push(), LinearConnectionRevokedError);
    states.forced.move.push({ kind: 'UNEXPECTED' });
    expectErr(await push(), LinearUnexpectedResponseError);
    expect(states.moves).toEqual([]);
  });
});
