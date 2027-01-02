import { linearEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { LINEAR_ISSUE_CREATED, LINEAR_ISSUE_DETACHED, LinearTicketIssue } from '../linear-ticket-issue.js';
import type { LinearTicketIssueTarget } from '../linear-ticket-issue.js';
import { LinearTicketIssueInvalidError, LinearUnexpectedResponseError } from '../linear.errors.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const PRODUCT = '00000000-0000-7000-8000-0000000000a1';
const AGENT = '00000000-0000-7000-8000-0000000000e1';
const ISSUE_ID = '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d';
const target: LinearTicketIssueTarget = { workspaceId: 'org-1', teamId: 'team-1', projectId: null };
const created = { id: ISSUE_ID, identifier: 'ENG-123', url: 'https://linear.app/acme/issue/ENG-123' };

describe('LinearTicketIssue (ADR-0124 §2)', () => {
  const clock = new FakeClock(new Date('2026-11-27T12:00:00.000Z'));
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const system = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'linear-ticket-issue' } });
  const agent = () => contexts.create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: AGENT, tenantAdmin: false, memberships: [], teamIds: [] } });

  it('reserves the issue of a ticket as pending, with the id Linear is asked to use, and records nothing yet', () => {
    const issue = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target }, agent()));

    expect(issue.toSnapshot()).toMatchObject({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, ...target, status: 'PENDING', identifier: null, url: null, requestedBy: AGENT, createdAt: null });
    expect(issue.peekEvents()).toEqual([]);
  });

  it.each([
    ['an issue id that is no UUID', { linearIssueId: 'not an id' }, 'linearIssueId'],
    ['an issue id that is a Linear-like id but no UUID v4', { linearIssueId: 'team-1' }, 'linearIssueId'],
    ['an issue id that is a UUID of another version', { linearIssueId: '00000000-0000-7000-8000-0000000000d1' }, 'linearIssueId'],
    ['a ticket id that is no UUID', { ticketId: 'TI-482' }, 'ticketId'],
    ['a product id that is no UUID', { productId: 'product 1' }, 'productId'],
    ['a target that is not of Linear ids', { target: { ...target, teamId: 'team 1' } }, 'target'],
  ] as const)('refuses to reserve %s, as a Result (never a throw in the store)', (_, override, field) => {
    const error = expectErr(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target, ...override }, system()), LinearTicketIssueInvalidError);
    expect(error.field).toBe(field);
  });

  it('keeps the ids in their canonical lowercase form, so another spelling finds the same reservation', () => {
    const issue = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET.toUpperCase(), productId: PRODUCT.toUpperCase(), linearIssueId: ISSUE_ID.toUpperCase(), target }, system()));

    expect(issue.toSnapshot()).toMatchObject({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID });
  });

  it('retargets a pending reservation to the current link: a new workspace gets a new issue id, the same workspace keeps it', () => {
    const issue = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target }, system()));
    const otherProduct = '00000000-0000-7000-8000-0000000000a2';

    expectOk(issue.retarget({ productId: otherProduct, target: { workspaceId: 'org-1', teamId: 'team-2', projectId: 'project-2' }, linearIssueId: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b' }));
    expect(issue.toSnapshot()).toMatchObject({ productId: otherProduct, workspaceId: 'org-1', teamId: 'team-2', projectId: 'project-2', linearIssueId: ISSUE_ID, status: 'PENDING' });

    expectOk(issue.retarget({ productId: otherProduct, target: { workspaceId: 'org-2', teamId: 'team-3', projectId: null }, linearIssueId: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b' }));
    expect(issue.toSnapshot()).toMatchObject({ workspaceId: 'org-2', teamId: 'team-3', projectId: null, linearIssueId: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b' });
    expect(issue.peekEvents()).toEqual([]);
  });

  it('never retargets a created issue, nor to ids it would not reserve', () => {
    const issue = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target }, system()));
    expectErr(issue.retarget({ productId: PRODUCT, target: { ...target, teamId: 'team 2' }, linearIssueId: ISSUE_ID }), LinearTicketIssueInvalidError);
    expectErr(issue.retarget({ productId: PRODUCT, target: { ...target, workspaceId: 'org-2' }, linearIssueId: 'nope' }), LinearTicketIssueInvalidError);

    expectOk(issue.markCreated(created, system()));
    expectErr(issue.retarget({ productId: PRODUCT, target: { ...target, teamId: 'team-2' }, linearIssueId: ISSUE_ID }), LinearTicketIssueInvalidError);
    expect(issue.toSnapshot().teamId).toBe('team-1');
  });

  it('records the created issue once, with ids only, as its event contract says', () => {
    const issue = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target }, system()));

    expectOk(issue.markCreated(created, system()));
    expectOk(issue.markCreated(created, system()));

    expect(issue.toSnapshot()).toMatchObject({ status: 'CREATED', identifier: 'ENG-123', url: created.url, createdAt: clock.now() });
    const events = issue.peekEvents();
    expect(events.map((event) => event.type)).toEqual([LINEAR_ISSUE_CREATED]);
    expect(events[0]?.payload).toEqual({ ticketIssueId: issue.id, ticketId: TICKET, productId: PRODUCT, workspaceId: 'org-1', linearTeamId: 'team-1', linearIssueId: ISSUE_ID });
    expect(linearEventSchemas[LINEAR_ISSUE_CREATED].safeParse(events[0]?.payload).success).toBe(true);
  });

  it('keeps the id Linear answered with, should it not be the one asked for', () => {
    const issue = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target }, system()));

    expectOk(issue.markCreated({ ...created, id: '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b' }, system()));

    expect(issue.toSnapshot().linearIssueId).toBe('9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b');
  });

  it.each([
    ['an identifier that is not a key and a number', { ...created, identifier: 'ENG 123 <b>' }],
    ['an address that is not https', { ...created, url: 'javascript:alert(1)' }],
    ['an https address outside Linear', { ...created, url: 'https://evil.example/acme/issue/ENG-123' }],
    ['an https address on a look-alike host', { ...created, url: 'https://linear.app.evil.example/acme/issue/ENG-123' }],
    ['an id that is not a Linear id', { ...created, id: 'x y' }],
  ])('refuses %s, and stays pending', (_, answer) => {
    const issue = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target }, system()));

    expectErr(issue.markCreated(answer, system()), LinearUnexpectedResponseError);
    expect(issue.toSnapshot().status).toBe('PENDING');
    expect(issue.peekEvents()).toEqual([]);
  });

  // ADR-0191 §7: what Tasuke put there is gone; only ids are left, so that nothing writes in that issue again.
  it.each(['PENDING', 'CREATED', 'DETACHED'] as const)('leaves a bare mark of a removed issue that was %s: no identifier, no address, nobody\'s issue any more', (state) => {
    const issue = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target }, system()));
    if (state !== 'PENDING') expectOk(issue.markCreated(created, system()));
    if (state === 'DETACHED') expectOk(issue.detach(system()));
    issue.pullEvents();

    expect(issue.markRemoved()).toBe(true);
    expect(issue.markRemoved()).toBe(false);

    expect(issue.toSnapshot()).toMatchObject({ status: 'REMOVED', identifier: null, url: null, linearIssueId: ISSUE_ID });
    expect(issue.created).toBeUndefined();
    expect(issue.detachedIssue).toBeUndefined();
    expect(expectOk(issue.detach(system()))).toBe(false);
    expectErr(issue.markCreated(created, system()), LinearTicketIssueInvalidError);
    expect(issue.pullEvents()).toEqual([]);
  });

  // ADR-0124 §8: a ticket moved to another product ends the sync with its issue. The link stays, as history; nothing reads it as the ticket's issue again.
  describe('detaching the issue of a ticket moved to another product (ADR-0124 §8)', () => {
    const createdIssue = (): LinearTicketIssue => {
      const issue = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target }, system()));
      expectOk(issue.markCreated(created, system()));
      issue.pullEvents();
      return issue;
    };

    it('ends the link of a created issue, keeping what it was, and records the detach once, with ids only, as its event contract says', () => {
      const issue = createdIssue();

      expect(expectOk(issue.detach(system()))).toBe(true);
      expect(expectOk(issue.detach(system()))).toBe(false);

      expect(issue.toSnapshot()).toMatchObject({ status: 'DETACHED', detachedAt: clock.now(), linearIssueId: ISSUE_ID, identifier: 'ENG-123', url: created.url });
      expect(issue.created).toBeUndefined(); // no path takes it for the ticket's issue any more
      expect(issue.detachedIssue).toEqual(created); // the issue it was, to say goodbye on
      const events = issue.pullEvents();
      expect(events.map((event) => event.type)).toEqual([LINEAR_ISSUE_DETACHED]);
      const payload = { ticketIssueId: issue.id, ticketId: TICKET, productId: PRODUCT, workspaceId: 'org-1', linearIssueId: ISSUE_ID };
      expect(events[0]?.payload).toEqual(payload);
      expect(linearEventSchemas[LINEAR_ISSUE_DETACHED].safeParse(payload).success).toBe(true);
    });

    it('ends a pending reservation too, which then has no issue to say goodbye on', () => {
      const issue = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target }, system()));

      expect(expectOk(issue.detach(system()))).toBe(true);

      expect(issue.toSnapshot()).toMatchObject({ status: 'DETACHED', detachedAt: clock.now() });
      expect(issue.detachedIssue).toBeUndefined();
    });

    it('is never created, nor retargeted, once detached: a late run of the creation task finds it ended', () => {
      const issue = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target }, system()));
      expectOk(issue.detach(system()));
      issue.pullEvents();

      expect(expectErr(issue.markCreated(created, system()), LinearTicketIssueInvalidError).field).toBe('status');
      expect(expectErr(issue.retarget({ productId: PRODUCT, target, linearIssueId: ISSUE_ID }), LinearTicketIssueInvalidError).field).toBe('status');
      expect(issue.toSnapshot().status).toBe('DETACHED');
      expect(issue.peekEvents()).toEqual([]);
    });
  });
});
