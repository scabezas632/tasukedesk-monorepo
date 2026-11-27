import { linearEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { LINEAR_ISSUE_CREATED, LinearTicketIssue } from '../linear-ticket-issue.js';
import type { LinearTicketIssueTarget } from '../linear-ticket-issue.js';
import { LinearUnexpectedResponseError } from '../linear.errors.js';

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

  it('refuses an id Linear would not take, or a target that is not of Linear ids', () => {
    expectErr(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: 'not an id', target }, system()), LinearUnexpectedResponseError);
    expectErr(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target: { ...target, teamId: 'team 1' } }, system()), LinearUnexpectedResponseError);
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
    ['an id that is not a Linear id', { ...created, id: 'x y' }],
  ])('refuses %s, and stays pending', (_, answer) => {
    const issue = expectOk(LinearTicketIssue.reserve({ ticketId: TICKET, productId: PRODUCT, linearIssueId: ISSUE_ID, target }, system()));

    expectErr(issue.markCreated(answer, system()), LinearUnexpectedResponseError);
    expect(issue.toSnapshot().status).toBe('PENDING');
    expect(issue.peekEvents()).toEqual([]);
  });
});
