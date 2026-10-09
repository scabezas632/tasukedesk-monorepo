import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000bb';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const SPECIALISTS = '00000000-0000-7000-8000-0000000000b2';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000cc';
const OTHER_CONTACT = '00000000-0000-7000-8000-0000000000cd';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';

const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
const ticket = (override: Partial<TicketSnapshot> = {}): Ticket =>
  Ticket.fromSnapshot({
    ...expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 1)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: 'jane@acme.example.com', companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    ).toSnapshot(),
    version: 1,
    ...override,
  });

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], options: { productId?: string; platformAdmin?: boolean } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  platformAdmin: options.platformAdmin ?? false,
  memberships: role === null ? [] : [{ productId: options.productId ?? PRODUCT, role }],
  teamIds,
});
const contact = (contactId: string, productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });

const helpDeskAgent = agent(ADA, 'AGENT', [TEAM]);
const specialist = agent(GRACE, 'AGENT', [SPECIALISTS]);
const supervisorOutside = agent(GRACE, 'SUPERVISOR', []);
const supervisorInside = agent(GRACE, 'SUPERVISOR', [TEAM]);
const adminOutside = agent(GRACE, 'PRODUCT_ADMIN', []);
const platformAdmin = agent(GRACE, null, [], { platformAdmin: true });
const agentOfAnotherProduct = agent(GRACE, 'AGENT', [TEAM], { productId: OTHER_PRODUCT });
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:create', 'tickets:read'] };
const system: ActorRef = { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' };

describe('TicketAccessPolicy (ADR-0017, ADR-0025: the owner team of the ticket, never "the help desk of the product")', () => {
  const policy = new TicketAccessPolicy();

  // The role x action table of auth-and-identity, read side: who sees a ticket, and as what.
  it.each([
    ['an AGENT of the owner team', helpDeskAgent, 'AGENT'],
    ['an AGENT of a specialist team: they work on escalations, not on the ticket', specialist, undefined],
    ['a SUPERVISOR not in the owner team (they see every team of the product)', supervisorOutside, 'AGENT'],
    ['a SUPERVISOR in the owner team', supervisorInside, 'AGENT'],
    ['a PRODUCT_ADMIN not in the owner team', adminOutside, 'AGENT'],
    ['a platform admin without a membership', platformAdmin, undefined],
    ['an AGENT of another product (a role in A grants nothing in B), even in a team with the same id', agentOfAnotherProduct, undefined],
    ['the contact who opened it', contact(CONTACT), 'CONTACT'],
    ['another contact', contact(OTHER_CONTACT), undefined],
    ['the same contact in another product (the token of one product opens nothing of another)', contact(CONTACT, OTHER_PRODUCT), undefined],
    ['a service (an API key creates tickets; reading is not in this slice)', service, undefined],
    ['the system', system, undefined],
  ])('%s sees it as %s', (_, actor, expected) => {
    expect(policy.viewerOf(actor, ticket()).match({ Some: (viewer) => viewer, None: () => undefined })).toBe(expected);
  });

  it('sees no ticket that has no product or no owner team yet (a ticket in triage: not built here), whoever asks', () => {
    const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
    for (const actor of [helpDeskAgent, supervisorOutside, adminOutside, contact(CONTACT), platformAdmin]) expect(policy.viewerOf(actor, triage).isNone()).toBe(true);
  });

  // ADR-0024, ADR-0025: the members of the OWNER team of the ticket with at least AGENT in the product. Seeing the ticket is not enough:
  // a SUPERVISOR outside the team sees it and does not discard it, like they do not take it for themselves.
  // ADR-0039: the subject is the help desk's to write, so the rule is the one of discarding: the members of the owner team, at least AGENT in the product.
  describe('canChangeSubject (the members of the owner team, at least AGENT in the product)', () => {
    it.each([
      ['an AGENT of the owner team', helpDeskAgent, true],
      ['a SUPERVISOR in the owner team', supervisorInside, true],
      ['a SUPERVISOR outside the owner team: they see the ticket, and it is not theirs to rewrite', supervisorOutside, false],
      ['a PRODUCT_ADMIN outside the owner team', adminOutside, false],
      ['an AGENT of a specialist team', specialist, false],
      ['a platform admin without a membership', platformAdmin, false],
      ['an AGENT of another product, even in a team with the same id', agentOfAnotherProduct, false],
      ['the contact who opened the ticket: a help desk rewrite is internal', contact(CONTACT), false],
      ['a service', service, false],
      ['the system', system, false],
    ])('%s: %s', (_, actor, allowed) => {
      expect(policy.canChangeSubject(actor, ticket())).toBe(allowed);
    });

    it('is no for a ticket in triage, whoever asks', () => {
      const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      for (const actor of [helpDeskAgent, supervisorInside, adminOutside, platformAdmin]) expect(policy.canChangeSubject(actor, triage)).toBe(false);
    });
  });

  // A7: the priority is the help desk's to set, so the rule is the one of discarding too: the members of the owner team, at least AGENT in the product.
  describe('canChangePriority (the members of the owner team, at least AGENT in the product)', () => {
    it.each([
      ['an AGENT of the owner team', helpDeskAgent, true],
      ['a SUPERVISOR in the owner team', supervisorInside, true],
      ['a SUPERVISOR outside the owner team: they see the ticket, and it is not theirs to set', supervisorOutside, false],
      ['a PRODUCT_ADMIN outside the owner team', adminOutside, false],
      ['an AGENT of a specialist team', specialist, false],
      ['a platform admin without a membership', platformAdmin, false],
      ['an AGENT of another product, even in a team with the same id', agentOfAnotherProduct, false],
      ['the contact who opened the ticket: how urgent it is for the help desk is internal', contact(CONTACT), false],
      ['a service', service, false],
      ['the system', system, false],
    ])('%s: %s', (_, actor, allowed) => {
      expect(policy.canChangePriority(actor, ticket())).toBe(allowed);
    });

    it('is no for a ticket in triage, whoever asks', () => {
      const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      for (const actor of [helpDeskAgent, supervisorInside, adminOutside, platformAdmin]) expect(policy.canChangePriority(actor, triage)).toBe(false);
    });
  });

  describe('canChangeTopic (ADR-0042: the members of the owner team, at least AGENT in the product)', () => {
    it.each([
      ['an AGENT of the owner team', helpDeskAgent, true],
      ['a SUPERVISOR in the owner team', supervisorInside, true],
      ['a SUPERVISOR outside the owner team: they see the ticket, and it is not theirs to set', supervisorOutside, false],
      ['a PRODUCT_ADMIN outside the owner team', adminOutside, false],
      ['an AGENT of a specialist team', specialist, false],
      ['a platform admin without a membership', platformAdmin, false],
      ['an AGENT of another product, even in a team with the same id', agentOfAnotherProduct, false],
      ['the contact who opened the ticket: the topic is a classification of the help desk', contact(CONTACT), false],
      ['a service', service, false],
      ['the system', system, false],
    ])('%s: %s', (_, actor, allowed) => {
      expect(policy.canChangeTopic(actor, ticket())).toBe(allowed);
    });

    it('is no for a ticket in triage, whoever asks', () => {
      const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      for (const actor of [helpDeskAgent, supervisorInside, adminOutside, platformAdmin]) expect(policy.canChangeTopic(actor, triage)).toBe(false);
    });
  });

  describe('canDiscard (discard and restore: members of the owner team, at least AGENT in the product)', () => {
    it.each([
      ['an AGENT of the owner team', helpDeskAgent, true],
      ['a SUPERVISOR in the owner team', supervisorInside, true],
      ['a PRODUCT_ADMIN in the owner team', agent(GRACE, 'PRODUCT_ADMIN', [TEAM]), true],
      ['a SUPERVISOR outside the owner team: they see the ticket, and it is not theirs to discard', supervisorOutside, false],
      ['a PRODUCT_ADMIN outside the owner team', adminOutside, false],
      ['an AGENT of a specialist team', specialist, false],
      ['a member of the owner team without a role in the product: a team member always has one, and without it they see nothing', agent(ADA, null, [TEAM]), false],
      ['a platform admin without a membership', platformAdmin, false],
      ['an AGENT of another product, even in a team with the same id', agentOfAnotherProduct, false],
      ['the contact who opened the ticket', contact(CONTACT), false],
      ['a service', service, false],
      ['the system', system, false],
    ])('%s: %s', (_, actor, allowed) => {
      expect(policy.canDiscard(actor, ticket())).toBe(allowed);
    });

    it('is no for a ticket in triage, whoever asks: that branch belongs to the triage team, which is not built yet', () => {
      const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      for (const actor of [helpDeskAgent, supervisorInside, adminOutside, platformAdmin]) expect(policy.canDiscard(actor, triage)).toBe(false);
    });
  });

  describe('canAssign (docs/04: members take a ticket; reassigning to another agent needs SUPERVISOR)', () => {
    it.each([
      ['an AGENT takes an unassigned ticket', helpDeskAgent, null, ADA, true],
      ['an AGENT takes a ticket they already have (idempotent)', helpDeskAgent, ADA, ADA, true],
      ['an AGENT cannot take a ticket another agent has: that is a reassignment', helpDeskAgent, GRACE, ADA, false],
      ['an AGENT cannot assign another agent', helpDeskAgent, null, GRACE, false],
      ['a SUPERVISOR outside the team assigns another agent', supervisorOutside, null, ADA, true],
      ['a SUPERVISOR reassigns a ticket another agent has', supervisorInside, ADA, GRACE, true],
      ['a PRODUCT_ADMIN assigns another agent', adminOutside, null, ADA, true],
      ['an AGENT of a specialist team cannot even see the ticket', specialist, null, GRACE, false],
      ['a platform admin without a membership', platformAdmin, null, ADA, false],
      ['an AGENT of another product', agentOfAnotherProduct, null, GRACE, false],
      ['the contact who opened the ticket', contact(CONTACT), null, ADA, false],
      ['a service', service, null, ADA, false],
      ['the system', system, null, ADA, false],
    ])('%s', (_, actor, current, target, allowed) => {
      expect(policy.canAssign(actor, ticket({ assigneeId: current }), target)).toBe(allowed);
    });
  });
});
