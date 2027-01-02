import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeLinearAccessTokens, FakeLinearIssues, FakeLinearPanelLinks, FakeLinearTicketSource, InMemoryLinearProductLinkRepository, InMemoryLinearTicketIssueRepository } from '../../../../test/fakes/in-memory-linear.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../shared/kernel/result.js';
import { TicketNotFoundError } from '../../../ticketing/domain/ticketing.errors.js';
import { LinearProductLink } from '../../domain/linear-product-link.js';
import type { LinearProductLinkSettings } from '../../domain/linear-product-link.js';
import { LINEAR_ISSUE_CREATED, LinearTicketIssue } from '../../domain/linear-ticket-issue.js';
import { LinearConnectionRevokedError, LinearNotConnectedError, LinearProductNotLinkedError, LinearUnavailableError, LinearUnexpectedResponseError } from '../../domain/linear.errors.js';
import { OpenLinearIssue } from '../open-linear-issue.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e5f';
const TEAM = '5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f01';
const PROJECT = '7a1b2c3d-4e5f-4a6b-8c7d-8e9f0a1b2c01';
const EMAIL = 'ana.perez@cliente.example';
const ISSUE_IDS = ['3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d', '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5e'];
const THEIR_ISSUE_ID = '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b';
const OTHER_WORKSPACE = '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e60';
const OTHER_TEAM = '5d1e0c4a-1b2c-4d3e-8f4a-5b6c7d8e9f02';
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-ticket-issue' };
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };
const PANEL_URL = `https://desk.example.com/inbox/${TICKET}?product=${PRODUCT}`;

const settings = (overrides: Partial<LinearProductLinkSettings> = {}): LinearProductLinkSettings => ({
  workspaceId: WORKSPACE,
  team: { id: TEAM, name: 'Engineering', key: 'ENG' },
  project: { id: PROJECT, name: 'Platform' },
  commentMode: 'INTERNAL_NOTE',
  content: { publicMessages: false, internalNotes: false },
  statusesFromLinear: [],
  statusesToLinear: [],
  ...overrides,
});

describe('OpenLinearIssue (ADR-0124 §2)', () => {
  const clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  let links: InMemoryLinearProductLinkRepository;
  let ticketIssues: InMemoryLinearTicketIssueRepository;
  let tickets: FakeLinearTicketSource;
  let tokens: FakeLinearAccessTokens;
  let issues: FakeLinearIssues;
  let panel: FakeLinearPanelLinks;
  let ids: string[];
  let logger: FakeAppLogger;

  const useCase = () =>
    new OpenLinearIssue({ accessTokens: tokens, links, ticketIssues, tickets, panel, issues, clock, contexts, newIssueId: () => ids.shift() ?? 'no-more-ids', logger });
  const open = (actor: ActorRef = system) => useCase().execute({ actor, ticketId: TICKET });
  const link = async (overrides: Partial<LinearProductLinkSettings> = {}): Promise<void> => {
    expectOk(await links.save(expectOk(LinearProductLink.link(PRODUCT, settings(overrides), contexts.create({ actor: system })))));
  };

  beforeEach(async () => {
    links = new InMemoryLinearProductLinkRepository();
    ticketIssues = new InMemoryLinearTicketIssueRepository();
    tokens = new FakeLinearAccessTokens();
    issues = new FakeLinearIssues();
    panel = new FakeLinearPanelLinks();
    ids = [...ISSUE_IDS];
    logger = new FakeAppLogger();
    tickets = new FakeLinearTicketSource().with({
      ticketId: TICKET,
      productId: PRODUCT,
      number: 'TI-482',
      subject: 'The VPN does not connect',
      productName: 'TI',
      requesterName: EMAIL,
      firstMessage: { text: `It refuses my password, write to ${EMAIL}`, truncated: false, attachmentNames: ['error.png'] },
      redacted: [EMAIL],
    });
    await link();
  });

  it("creates the issue in the link's team and project with the id it reserved, links the ticket, and records it once", async () => {
    const opened = expectOk(await open());

    expect(opened).toEqual({ created: true, issue: { identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' } });
    expect(issues.issues).toEqual([expect.objectContaining({ id: ISSUE_IDS[0], teamId: TEAM, projectId: PROJECT, title: 'TI-482 The VPN does not connect' })]);
    expect(issues.links).toEqual([{ issueId: ISSUE_IDS[0], url: PANEL_URL, title: 'TI-482 en Tasuke Desk', subtitle: 'TI' }]);
    expect(ticketIssues.stored()).toEqual([expect.objectContaining({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_IDS[0], identifier: 'ENG-1', status: 'CREATED', workspaceId: WORKSPACE, teamId: TEAM, requestedBy: null })]);
    expect(ticketIssues.outbox.map((event) => event.type)).toEqual([LINEAR_ISSUE_CREATED]);
  });

  it('never sends the requester e-mail, and leaves the first message out while public messages are off', async () => {
    expectOk(await open());

    const sent = JSON.stringify(issues.issues);
    expect(sent).not.toContain(EMAIL);
    expect(sent).not.toContain('refuses my password');
  });

  it('adds the first message with its file names linked to the ticket when public messages are on', async () => {
    links = new InMemoryLinearProductLinkRepository();
    await link({ content: { publicMessages: true, internalNotes: false } });

    expectOk(await open());

    expect(issues.issues[0]?.description).toContain('> It refuses my password, write to \\[correo\\]');
    expect(issues.issues[0]?.description).toContain(`[error.png](${PANEL_URL})`);
    expect(JSON.stringify(issues.issues)).not.toContain(EMAIL);
  });

  // ADR-0124 §8: the ticket moved to another product, where the NEW ticket gets an issue of its own; this one never gets a second.
  it.each(['CREATED', 'PENDING'] as const)('creates nothing for a ticket whose issue was detached while %s, asking Linear nothing', async (state) => {
    const ended = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b', target: { workspaceId: WORKSPACE, teamId: TEAM, projectId: PROJECT } }, contexts.create({ actor: system })));
    if (state === 'CREATED') expectOk(ended.markCreated({ id: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b', identifier: 'ENG-9', url: 'https://linear.app/acme/issue/ENG-9' }, contexts.create({ actor: system })));
    expectOk(ended.detach(contexts.create({ actor: system })));
    expectOk(await ticketIssues.save(ended));

    expect(expectErr(await open(agent), LinearProductNotLinkedError).reason).toBe('TICKET_MOVED');
    expect(issues.calls).toEqual([]);
    expect(ticketIssues.stored()).toEqual([expect.objectContaining({ status: 'DETACHED', version: 1 })]);
  });

  it('creates no other issue for a ticket whose issue was removed (ADR-0191 §7)', async () => {
    expectOk(await open());
    const stored = (await ticketIssues.findByTicket(ticketIssues.stored()[0]?.ticketId ?? '')).unwrap();
    stored.markRemoved();
    expectOk(await ticketIssues.save(stored));
    issues.calls.length = 0;

    expect(expectErr(await open(agent), LinearProductNotLinkedError).reason).toBe('ISSUE_REMOVED');
    expect(issues.calls).toEqual([]);
  });

  it('answers the issue the ticket already has, and asks Linear nothing', async () => {
    expectOk(await open());
    issues.calls.length = 0;

    expect(expectOk(await open(agent))).toEqual({ created: false, issue: { identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' } });
    expect(issues.calls).toEqual([]);
    expect(issues.issues).toHaveLength(1);
  });

  it('creates no second issue when the answer of the first was lost: the retry finds the reserved id', async () => {
    issues.loseNextCreateAnswer = true;

    expectErr(await open(), LinearUnavailableError);
    expect(ticketIssues.stored()).toEqual([expect.objectContaining({ status: 'PENDING', linearIssueId: ISSUE_IDS[0] })]);

    expect(expectOk(await open()).created).toBe(true);
    expect(issues.issues).toHaveLength(1);
    expect(issues.calls).toEqual(['find', 'create', 'find', 'link']);
    expect(ticketIssues.stored()).toEqual([expect.objectContaining({ status: 'CREATED', linearIssueId: ISSUE_IDS[0] })]);
  });

  it('reads the issue back when Linear refuses a create of the reserved id, instead of failing or creating again', async () => {
    issues.forced.find.push({ kind: 'OK', value: null });
    issues.forced.create.push({ kind: 'UNEXPECTED' });
    issues.issues.push({ id: ISSUE_IDS[0] ?? '', teamId: TEAM, projectId: PROJECT, title: 't', description: 'd', identifier: 'ENG-9', url: 'https://linear.app/acme/issue/ENG-9' });

    expect(expectOk(await open()).issue.identifier).toBe('ENG-9');
    expect(issues.calls).toEqual(['find', 'create', 'find', 'link']);
  });

  it('fails as unexpected when the refused create cannot be found either, and keeps the reservation for a later try', async () => {
    issues.forced.create.push({ kind: 'UNEXPECTED' });

    expectErr(await open(), LinearUnexpectedResponseError);
    expect(ticketIssues.stored()).toEqual([expect.objectContaining({ status: 'PENDING' })]);
  });

  it('says when Linear asked to wait, with its Retry-After', async () => {
    const retryAt = new Date(clock.now().getTime() + 30_000);
    issues.forced.create.push({ kind: 'RATE_LIMITED', retryAt });

    const error = expectErr(await open(), LinearUnavailableError);
    expect(error).toMatchObject({ retryAt, rateLimited: true });
  });

  it('retries the link when Linear is unavailable for it, and links it on the next run without a second issue', async () => {
    issues.forced.link.push({ kind: 'UNAVAILABLE' });

    expectErr(await open(), LinearUnavailableError);
    expectOk(await open());

    expect(issues.issues).toHaveLength(1);
    expect(issues.links).toHaveLength(1);
  });

  it('creates the issue without a link attachment when the installation has no panel address', async () => {
    panel.base = undefined;

    expectOk(await open());

    expect(issues.calls).toEqual(['find', 'create']);
    expect(issues.issues[0]?.description).not.toContain('](');
  });

  it('keeps who asked for it when an agent did', async () => {
    expectOk(await open(agent));

    expect(ticketIssues.stored()[0]?.requestedBy).toBe(AGENT);
  });

  it.each([
    ['the product has no link', () => {
      links = new InMemoryLinearProductLinkRepository();
      return Promise.resolve();
    }, 'NOT_LINKED'],
    ['the link is of another workspace than the connection', async () => {
      links = new InMemoryLinearProductLinkRepository();
      await link({ workspaceId: '8f3c1c1e-0d5b-4c43-9a4e-6f1f2c3d4e60' });
    }, 'WORKSPACE_MISMATCH'],
    ['the ticket is in triage', () => {
      tickets.with({ ticketId: TICKET, productId: null, number: 'TRI-1', subject: null, productName: '', requesterName: 'Ana', firstMessage: null });
      return Promise.resolve();
    }, 'NO_PRODUCT'],
  ] as const)('refuses when %s, reserving nothing and asking Linear nothing', async (_, arrange, reason) => {
    await arrange();

    const error = expectErr(await open(), LinearProductNotLinkedError);
    expect(error.reason).toBe(reason);
    expect(ticketIssues.stored()).toEqual([]);
    expect(issues.calls).toEqual([]);
  });

  it('answers not found for a ticket that does not exist', async () => {
    tickets = new FakeLinearTicketSource();

    expectErr(await useCase().execute({ actor: system, ticketId: TICKET }), TicketNotFoundError);
  });

  it.each([
    ['not connected', new LinearNotConnectedError()],
    ['revoked', new LinearConnectionRevokedError()],
  ] as const)('passes on a connection that is %s, reserving nothing', async (_, failure) => {
    tokens.answer = Err(failure);

    const result = await open();
    expect(result.isErr() && result.unwrapErr()).toBe(failure);
    expect(ticketIssues.stored()).toEqual([]);
  });

  it('is revoked when Linear refuses the access token', async () => {
    issues.forced.find.push({ kind: 'REJECTED' });

    expectErr(await open(), LinearConnectionRevokedError);
  });

  it('answers not found for a ticket id that is no UUID, and asks nobody', async () => {
    expectErr(await useCase().execute({ actor: system, ticketId: 'TI-482' }), TicketNotFoundError);

    expect(tokens.asked).toEqual([]);
    expect(issues.calls).toEqual([]);
  });

  it('keeps the issue it created when Linear refuses the link attachment for good, and logs it', async () => {
    issues.forced.link.push({ kind: 'UNEXPECTED' });

    expect(expectOk(await open()).created).toBe(true);

    expect(ticketIssues.stored()).toEqual([expect.objectContaining({ status: 'CREATED', identifier: 'ENG-1' })]);
    expect(logger.warnings).toEqual([{ event: 'linear_issue_link_not_attached', fields: { ticketId: TICKET, linearIssueId: ISSUE_IDS[0], code: 'LINEAR_UNEXPECTED_RESPONSE' } }]);
  });

  describe('a pending reservation whose target is no longer the link (review R3-stale-pending-target)', () => {
    beforeEach(async () => {
      issues.forced.create.push({ kind: 'UNAVAILABLE' });
      expectErr(await open(), LinearUnavailableError);
      issues.calls.length = 0;
    });

    it('creates the issue in the workspace connected now, with a fresh id, when the organization connected another workspace', async () => {
      tokens.answer = Ok({ accessToken: 'access-2', appActorId: 'app-user-2', workspaceId: OTHER_WORKSPACE });
      links = new InMemoryLinearProductLinkRepository();
      await link({ workspaceId: OTHER_WORKSPACE, team: { id: OTHER_TEAM, name: 'Support', key: 'SUP' }, project: null });

      expect(expectOk(await open()).created).toBe(true);

      expect(issues.issues).toEqual([expect.objectContaining({ id: ISSUE_IDS[1], teamId: OTHER_TEAM, projectId: null })]);
      expect(ticketIssues.stored()).toEqual([expect.objectContaining({ status: 'CREATED', linearIssueId: ISSUE_IDS[1], workspaceId: OTHER_WORKSPACE, teamId: OTHER_TEAM })]);
    });

    it("follows the link to another team of the same workspace, keeping the reserved id so an earlier try's issue is still found", async () => {
      links = new InMemoryLinearProductLinkRepository();
      await link({ team: { id: OTHER_TEAM, name: 'Support', key: 'SUP' }, project: null });

      expectOk(await open());

      expect(issues.issues).toEqual([expect.objectContaining({ id: ISSUE_IDS[0], teamId: OTHER_TEAM, projectId: null })]);
      expect(ticketIssues.stored()).toEqual([expect.objectContaining({ linearIssueId: ISSUE_IDS[0], teamId: OTHER_TEAM, projectId: null })]);
    });

    it('stops with a conflict, asking Linear nothing, when another run changed the reservation while it was retargeted', async () => {
      links = new InMemoryLinearProductLinkRepository();
      await link({ team: { id: OTHER_TEAM, name: 'Support', key: 'SUP' } });
      ticketIssues.beforeNextWrite = () => {
        const theirs = ticketIssues.stored()[0];
        if (theirs !== undefined) void ticketIssues.save(LinearTicketIssue.fromSnapshot(theirs));
      };

      expectErr(await open(), ConcurrencyError);
      expect(issues.calls).toEqual([]);
    });
  });

  describe('races (review R3-concurrency-paths-untested)', () => {
    const theirReservation = () =>
      expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: THEIR_ISSUE_ID, target: { workspaceId: WORKSPACE, teamId: TEAM, projectId: PROJECT } }, contexts.create({ actor: agent })));

    it('goes on with the reservation of a run that reserved the ticket first, so both ask Linear for the same id', async () => {
      ticketIssues.beforeNextWrite = () => void ticketIssues.save(theirReservation());

      expectOk(await open());

      expect(issues.issues).toEqual([expect.objectContaining({ id: THEIR_ISSUE_ID })]);
      expect(ticketIssues.stored()).toEqual([expect.objectContaining({ linearIssueId: THEIR_ISSUE_ID, status: 'CREATED', requestedBy: AGENT })]);
    });

    it('answers the issue of a run that reserved and created it first, and asks Linear nothing', async () => {
      ticketIssues.beforeNextWrite = () => {
        const theirs = theirReservation();
        expectOk(theirs.markCreated({ id: THEIR_ISSUE_ID, identifier: 'ENG-7', url: 'https://linear.app/acme/issue/ENG-7' }, contexts.create({ actor: agent })));
        void ticketIssues.save(theirs);
      };

      expect(expectOk(await open())).toEqual({ created: false, issue: { identifier: 'ENG-7', url: 'https://linear.app/acme/issue/ENG-7' } });
      expect(issues.calls).toEqual([]);
    });

    const racingTheFinalSave = (race: () => void) => {
      const linkUrl = issues.linkUrl.bind(issues);
      issues.linkUrl = (...args) => {
        ticketIssues.beforeNextWrite = race;
        return linkUrl(...args);
      };
    };

    it('answers the same issue when a concurrent run marked it created first', async () => {
      racingTheFinalSave(() => {
        const stored = ticketIssues.stored()[0];
        if (stored === undefined) return;
        const theirs = LinearTicketIssue.fromSnapshot(stored);
        expectOk(theirs.markCreated({ id: ISSUE_IDS[0] ?? '', identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' }, contexts.create({ actor: agent })));
        void ticketIssues.save(theirs);
      });

      expect(expectOk(await open())).toEqual({ created: false, issue: { identifier: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1' } });
      expect(ticketIssues.outbox.map((event) => event.type)).toEqual([LINEAR_ISSUE_CREATED]);
    });

    it('fails with the conflict when the final save loses to a run that did not create it, for the task to retry', async () => {
      racingTheFinalSave(() => {
        const stored = ticketIssues.stored()[0];
        if (stored !== undefined) void ticketIssues.save(LinearTicketIssue.fromSnapshot(stored));
      });

      expectErr(await open(), ConcurrencyError);
      expect(ticketIssues.stored()).toEqual([expect.objectContaining({ status: 'PENDING' })]);
    });

    // t8b: the ticket moved while the creation task was asking Linear. Its save loses to the detach, nothing of the late issue is kept, and the retry ends.
    it('keeps the link detached when the ticket moved while a late run was creating its issue, and its retry creates nothing', async () => {
      racingTheFinalSave(() => {
        const stored = ticketIssues.stored()[0];
        if (stored === undefined) return;
        const moved = LinearTicketIssue.fromSnapshot(stored);
        expectOk(moved.detach(contexts.create({ actor: system })));
        void ticketIssues.save(moved);
      });

      expectErr(await open(), ConcurrencyError);
      expect(ticketIssues.stored()).toEqual([expect.objectContaining({ status: 'DETACHED', identifier: null })]);
      expect(ticketIssues.outbox.map((event) => event.type)).not.toContain(LINEAR_ISSUE_CREATED);

      const calls = issues.calls.length;
      expect(expectErr(await open(), LinearProductNotLinkedError).reason).toBe('TICKET_MOVED');
      expect(issues.calls).toHaveLength(calls);
    });
  });
});
