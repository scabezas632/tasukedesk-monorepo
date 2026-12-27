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

const agent = (agentId: string, role: ProductRole | null, teamIds: readonly string[], options: { productId?: string; tenantAdmin?: boolean } = {}): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: options.tenantAdmin ?? false,
  memberships: role === null ? [] : [{ productId: options.productId ?? PRODUCT, role }],
  teamIds,
});
const contact = (contactId: string, productId = PRODUCT): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });

const helpDeskAgent = agent(ADA, 'AGENT', [TEAM]);
const specialist = agent(GRACE, 'AGENT', [SPECIALISTS]);
const supervisorOutside = agent(GRACE, 'SUPERVISOR', []);
const supervisorInside = agent(GRACE, 'SUPERVISOR', [TEAM]);
const adminOutside = agent(GRACE, 'PRODUCT_ADMIN', []);
const tenantAdmin = agent(GRACE, null, [], { tenantAdmin: true });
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
    ['a platform admin without a membership', tenantAdmin, undefined],
    ['an AGENT of another product (a role in A grants nothing in B), even in a team with the same id', agentOfAnotherProduct, undefined],
    ['the contact who opened it', contact(CONTACT), 'CONTACT'],
    ['another contact', contact(OTHER_CONTACT), undefined],
    ['the same contact in another product (the token of one product opens nothing of another)', contact(CONTACT, OTHER_PRODUCT), undefined],
    ['a service (an API key creates tickets; reading is not in this slice)', service, undefined],
    ['the system', system, undefined],
  ])('%s sees it as %s', (_, actor, expected) => {
    expect(policy.viewerOf(actor, ticket()).match({ Some: (viewer) => viewer, None: () => undefined })).toBe(expected);
  });

  // ADR-0110 §2: an internal request is in no view of the customer, not even of the contact it was opened with; the agents keep working and reading it.
  it('hides an internal request from every contact, the one it was opened with included, and keeps it for the agents', () => {
    const internal = ticket({ source: 'INTERNAL' });
    expect(policy.viewerOf(contact(CONTACT), internal).isNone()).toBe(true);
    expect(policy.readerOf(contact(CONTACT), internal, []).isNone()).toBe(true);
    expect(policy.canRead(contact(CONTACT), internal)).toBe(false);
    expect(policy.viewerOf(helpDeskAgent, internal).match({ Some: (viewer) => viewer, None: () => undefined })).toBe('AGENT');
    expect(policy.readerOf(specialist, internal, []).match({ Some: (reader) => reader, None: () => undefined })).toBe('PRODUCT_AGENT');
  });

  // ADR-0116 §9: a customer of a group's widget sees their own tickets of every product that is a member of the group NOW, plus the ones that entered through
  // the group even after their product left it; never another group's ticket of a product that is not a member, nor another contact's, nor an internal request.
  describe('a customer of a group (ADR-0116 §9)', () => {
    const GROUP = '00000000-0000-7000-8000-0000000000f1';
    const OTHER_GROUP = '00000000-0000-7000-8000-0000000000f2';
    const ALIAS = '00000000-0000-7000-8000-0000000000f3';
    const ofGroup = (contactId: string, memberProductIds?: readonly string[], groupId = GROUP): ActorRef => ({
      type: 'CONTACT',
      tenantId: TEST_TENANT_ID,
      contactId,
      groupId,
      companyScope: false,
      ...(memberProductIds === undefined ? {} : { memberProductIds }),
    });
    const throughGroup = (groupId: string, productId = OTHER_PRODUCT): Ticket => ticket({ productId, groupId, aliasId: ALIAS, aliasLabel: 'Algo no funciona' });
    const sees = (actor: ActorRef, seen: Ticket): string | undefined => policy.viewerOf(actor, seen).match({ Some: (viewer) => viewer, None: () => undefined });

    it.each<[string, ActorRef, Ticket, string | undefined]>([
      ['their ticket of a member product, opened elsewhere (a product widget, e-mail)', ofGroup(CONTACT, [PRODUCT]), ticket(), 'CONTACT'],
      ['their ticket that entered through the group, its product no longer a member', ofGroup(CONTACT, []), throughGroup(GROUP), 'CONTACT'],
      ['their ticket that entered through the group, the members not read', ofGroup(CONTACT), throughGroup(GROUP), 'CONTACT'],
      ['their ticket of a product that is not a member, opened elsewhere', ofGroup(CONTACT, [OTHER_PRODUCT]), ticket(), undefined],
      ['their ticket of another group, its product not a member', ofGroup(CONTACT, [PRODUCT]), throughGroup(OTHER_GROUP), undefined],
      ['their ticket of a member product, the members not read', ofGroup(CONTACT), ticket(), undefined],
      ["another contact's ticket of a member product", ofGroup(OTHER_CONTACT, [PRODUCT]), ticket(), undefined],
      ["another contact's ticket that entered through the group", ofGroup(OTHER_CONTACT, []), throughGroup(GROUP), undefined],
      ['their internal request of a member product', ofGroup(CONTACT, [PRODUCT]), ticket({ source: 'INTERNAL' }), undefined],
    ])('%s: %s', (_, actor, seen, expected) => {
      expect(sees(actor, seen)).toBe(expected);
      expect(policy.canRead(actor, seen)).toBe(expected !== undefined);
    });

    it('works nothing an agent works: the customer of a group is a CONTACT viewer only', () => {
      const actor = ofGroup(CONTACT, [PRODUCT]);
      expect(policy.canReplyToCustomer(actor, ticket())).toBe(false);
      expect(policy.listScopeOf(actor)).toBeUndefined();
      expect(policy.workerOf(actor, ticket()).match({ Some: (viewer) => viewer, None: () => undefined })).toBe('CONTACT');
    });
  });

  // ADR-0063 §1: reading is wider than working. Every agent with a role in the ticket's product reads it; `viewerOf` above stays who WORKS it.
  it.each([
    ['an AGENT of the owner team', helpDeskAgent, [], 'AGENT'],
    ['a SUPERVISOR not in the owner team', supervisorOutside, [], 'AGENT'],
    ['an AGENT of another team of the product, the ticket never escalated to it', specialist, [], 'PRODUCT_AGENT'],
    ['an AGENT of a team an escalation of the ticket passed through (ADR-0055 §6)', specialist, [SPECIALISTS], 'SPECIALIST'],
    ['a member of an escalated team without a role in the product', agent(GRACE, null, [SPECIALISTS]), [SPECIALISTS], undefined],
    ['a platform admin without a membership', tenantAdmin, [], undefined],
    ['an AGENT of another product, even in a team with the same id', agentOfAnotherProduct, [TEAM], undefined],
    ['the contact who opened it', contact(CONTACT), [], 'CONTACT'],
    ['another contact', contact(OTHER_CONTACT), [], undefined],
    ['a service', service, [], undefined],
    ['the system', system, [], undefined],
  ])('%s reads it as %s', (_, actor, escalatedTeamIds, expected) => {
    expect(policy.readerOf(actor, ticket(), escalatedTeamIds).match({ Some: (reader) => reader, None: () => undefined })).toBe(expected);
    expect(policy.canRead(actor, ticket())).toBe(expected !== undefined); // a specialist has a role in the product: they read it anyway
  });

  // ADR-0063 §5: widening the reads widens nothing else. An agent of the product who only reads the ticket works none of it but its topic, priority and assignee.
  it('lets an agent who only reads the ticket do none of the other writes', () => {
    const conditions = { minimumRole: null, assigneeOnly: false, teamIds: [] };
    for (const reader of [specialist, agent(GRACE, 'AGENT', [])]) {
      expect(policy.viewerOf(reader, ticket()).isNone()).toBe(true);
      expect(policy.canTransition(reader, ticket(), conditions)).toBe(false);
      expect(policy.canDiscard(reader, ticket())).toBe(false);
      expect(policy.canChangeSubject(reader, ticket())).toBe(false);
      expect(policy.canReplyToCustomer(reader, ticket())).toBe(false);
      expect(policy.canLinkCustomerCompany(reader, ticket())).toBe(false);
      expect([policy.canChangeTopic(reader, ticket()), policy.canChangePriority(reader, ticket()), policy.canAssign(reader, ticket())]).toEqual([true, true, true]);
    }
  });

  // ADR-0121 §2, §3: the read-only VIEWER reads every ticket of its product and writes nothing of it. A VIEWER never belongs to a team, but the policy does not
  // lean on that: a VIEWER in the owner team, or the current assignee, still works nothing.
  describe('a VIEWER of the product (ADR-0121: read only)', () => {
    const viewer = agent(GRACE, 'VIEWER', []);
    const viewerInOwnerTeam = agent(GRACE, 'VIEWER', [TEAM]);
    const conditions = { minimumRole: null, assigneeOnly: false, teamIds: [] };

    it.each([
      ['with no team', viewer, null],
      ['in the owner team', viewerInOwnerTeam, null],
      ['as the current assignee', viewer, GRACE],
    ])('reads the ticket as a product agent and writes nothing of it, %s', (_, actor, assigneeId) => {
      const t = ticket({ assigneeId });
      expect(policy.readerOf(actor, t, []).match({ Some: (reader) => reader, None: () => undefined })).toBe('PRODUCT_AGENT');
      expect(policy.canRead(actor, t)).toBe(true);
      expect(policy.viewerOf(actor, t).isNone()).toBe(true);
      expect(policy.workerOf(actor, t).isNone()).toBe(true);
      expect(policy.readsOnly(actor, t)).toBe(true);
      expect({
        transition: policy.canTransition(actor, t, conditions),
        reply: policy.canReplyToCustomer(actor, t),
        relate: policy.canRelate(actor, t),
        discard: policy.canDiscard(actor, t),
        subject: policy.canChangeSubject(actor, t),
        suppressSurvey: policy.canSuppressSatisfactionSurvey(actor, t),
        priority: policy.canChangePriority(actor, t),
        topic: policy.canChangeTopic(actor, t),
        customFields: policy.canChangeCustomFields(actor, t),
        tags: policy.canChangeTags(actor, t),
        assign: policy.canAssign(actor, t),
        companyLink: policy.canLinkCustomerCompany(actor, t),
      }).toEqual({
        transition: false, reply: false, relate: false, discard: false, subject: false, suppressSurvey: false,
        priority: false, topic: false, customFields: false, tags: false, assign: false, companyLink: false,
      });
    });

    it('tells read-only access only of a VIEWER: never of a role that works, nor of somebody who does not read the ticket', () => {
      for (const actor of [agent(ADA, 'AGENT', [TEAM]), agent(GRACE, 'AGENT', []), agent(GRACE, 'SUPERVISOR', []), agent(GRACE, 'PRODUCT_ADMIN', [])]) expect(policy.readsOnly(actor, ticket())).toBe(false);
      expect(policy.readsOnly(agent(GRACE, 'VIEWER', [], { productId: OTHER_PRODUCT }), ticket())).toBe(false);
    });

    it('lists every ticket of its product, as any role there', () => {
      expect(policy.listScopeOf(viewer)).toEqual({ wholeProductIds: [PRODUCT], memberProductIds: [PRODUCT], teamIds: [] });
    });

    it('reads nothing of another product', () => {
      expect(policy.canRead(agent(GRACE, 'VIEWER', [], { productId: OTHER_PRODUCT }), ticket())).toBe(false);
    });

    it('keeps the product writes for an AGENT of another team (ADR-0063 §2, §3 unchanged)', () => {
      const other = agent(GRACE, 'AGENT', []);
      expect([policy.canChangePriority(other, ticket()), policy.canChangeTopic(other, ticket()), policy.canChangeCustomFields(other, ticket()), policy.canChangeTags(other, ticket()), policy.canAssign(other, ticket())]).toEqual([true, true, true, true, true]);
    });
  });

  // ADR-0063 §7: the current assignee works the ticket like its owner team (notes, attachments, transitions, split), derived from the ticket, never stored.
  describe('workerOf (viewerOf plus the current assignee with a role in the product, ADR-0063 §7)', () => {
    it.each([
      ['an AGENT of the owner team, whoever has the ticket', helpDeskAgent, GRACE, 'AGENT'],
      ['a SUPERVISOR outside the owner team', supervisorOutside, null, 'AGENT'],
      ['an AGENT of another team of the product who is the current assignee', specialist, GRACE, 'AGENT'],
      ['an AGENT of another team of the product, the ticket on somebody else', specialist, ADA, undefined],
      ['an AGENT of another team of the product, the ticket unassigned', specialist, null, undefined],
      ['the assignee who lost their role in the product', agent(GRACE, null, [SPECIALISTS]), GRACE, undefined],
      ['the assignee with a role in another product only', agent(GRACE, 'AGENT', [SPECIALISTS], { productId: OTHER_PRODUCT }), GRACE, undefined],
      ['the contact who opened it', contact(CONTACT), GRACE, 'CONTACT'],
      ['a service', service, GRACE, undefined],
    ])('%s works it as %s', (_, actor, assigneeId, expected) => {
      expect(policy.workerOf(actor, ticket({ assigneeId })).match({ Some: (worker) => worker, None: () => undefined })).toBe(expected);
    });

    it('lets the assignee of another team transition under every condition of the workflow, and loses it with the assignment', () => {
      const open = { minimumRole: null, assigneeOnly: false, teamIds: [] };
      expect(policy.canTransition(specialist, ticket({ assigneeId: GRACE }), open)).toBe(true);
      expect(policy.canTransition(specialist, ticket({ assigneeId: GRACE }), { ...open, assigneeOnly: true })).toBe(true);
      expect(policy.canTransition(specialist, ticket({ assigneeId: GRACE }), { ...open, minimumRole: 'SUPERVISOR' })).toBe(false);
      expect(policy.canTransition(specialist, ticket({ assigneeId: GRACE }), { ...open, teamIds: [TEAM] })).toBe(false);
      expect(policy.canTransition(specialist, ticket({ assigneeId: ADA }), open)).toBe(false);
      expect(policy.canTransition(specialist, ticket({ assigneeId: null }), open)).toBe(false);
    });

    it('grants the assignee of another team no reply, subject, discard or company link', () => {
      const assigned = ticket({ assigneeId: GRACE });
      expect(policy.viewerOf(specialist, assigned).isNone()).toBe(true);
      expect(policy.canReplyToCustomer(specialist, assigned)).toBe(false);
      expect(policy.canChangeSubject(specialist, assigned)).toBe(false);
      expect(policy.canDiscard(specialist, assigned)).toBe(false);
      expect(policy.canLinkCustomerCompany(agent(GRACE, 'PRODUCT_ADMIN', []), ticket({ assigneeId: ADA }))).toBe(true); // the admin's own rule, untouched
      expect(policy.canLinkCustomerCompany(specialist, assigned)).toBe(false);
    });

    it('is nobody for a ticket in triage', () => {
      const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null, assigneeId: GRACE });
      expect(policy.workerOf(specialist, triage).isNone()).toBe(true);
    });
  });

  it('sees no ticket that has no product or no owner team yet (a ticket in triage: not built here), whoever asks', () => {
    const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
    for (const actor of [helpDeskAgent, supervisorOutside, adminOutside, contact(CONTACT), tenantAdmin]) expect(policy.viewerOf(actor, triage).isNone()).toBe(true);
    for (const actor of [helpDeskAgent, specialist, adminOutside, tenantAdmin]) expect(policy.readerOf(actor, triage, [SPECIALISTS]).isNone()).toBe(true);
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
      ['a platform admin without a membership', tenantAdmin, false],
      ['an AGENT of another product, even in a team with the same id', agentOfAnotherProduct, false],
      ['the contact who opened the ticket: a help desk rewrite is internal', contact(CONTACT), false],
      ['a service', service, false],
      ['the system', system, false],
    ])('%s: %s', (_, actor, allowed) => {
      expect(policy.canChangeSubject(actor, ticket())).toBe(allowed);
    });

    it('is no for a ticket in triage, whoever asks', () => {
      const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      for (const actor of [helpDeskAgent, supervisorInside, adminOutside, tenantAdmin]) expect(policy.canChangeSubject(actor, triage)).toBe(false);
    });
  });

  // ADR-0063 §2 (amending A7): every agent with a role in the ticket's product sets its priority, whatever their team.
  describe('canChangePriority (every agent with a role in the product, ADR-0063)', () => {
    it.each([
      ['an AGENT of the owner team', helpDeskAgent, true],
      ['a SUPERVISOR in the owner team', supervisorInside, true],
      ['a SUPERVISOR outside the owner team', supervisorOutside, true],
      ['a PRODUCT_ADMIN outside the owner team', adminOutside, true],
      ['an AGENT of another team of the product (a specialist team)', specialist, true],
      ['a member of the owner team without a role in the product', agent(ADA, null, [TEAM]), false],
      ['a platform admin without a membership', tenantAdmin, false],
      ['an AGENT of another product, even in a team with the same id', agentOfAnotherProduct, false],
      ['the contact who opened the ticket: how urgent it is for the help desk is internal', contact(CONTACT), false],
      ['a service', service, false],
      ['the system', system, false],
    ])('%s: %s', (_, actor, allowed) => {
      expect(policy.canChangePriority(actor, ticket())).toBe(allowed);
    });

    it('is no for a ticket in triage, whoever asks', () => {
      const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      for (const actor of [helpDeskAgent, supervisorInside, adminOutside, tenantAdmin]) expect(policy.canChangePriority(actor, triage)).toBe(false);
    });
  });

  describe('canChangeTopic (ADR-0042 as amended by ADR-0063: every agent with a role in the product)', () => {
    it.each([
      ['an AGENT of the owner team', helpDeskAgent, true],
      ['a SUPERVISOR in the owner team', supervisorInside, true],
      ['a SUPERVISOR outside the owner team', supervisorOutside, true],
      ['a PRODUCT_ADMIN outside the owner team', adminOutside, true],
      ['an AGENT of another team of the product (a specialist team)', specialist, true],
      ['a member of the owner team without a role in the product', agent(ADA, null, [TEAM]), false],
      ['a platform admin without a membership', tenantAdmin, false],
      ['an AGENT of another product, even in a team with the same id', agentOfAnotherProduct, false],
      ['the contact who opened the ticket: the topic is a classification of the help desk', contact(CONTACT), false],
      ['a service', service, false],
      ['the system', system, false],
    ])('%s: %s', (_, actor, allowed) => {
      expect(policy.canChangeTopic(actor, ticket())).toBe(allowed);
    });

    it('is no for a ticket in triage, whoever asks', () => {
      const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      for (const actor of [helpDeskAgent, supervisorInside, adminOutside, tenantAdmin]) expect(policy.canChangeTopic(actor, triage)).toBe(false);
    });
  });

  // ADR-0091 §2: the same readers who change the topic and the priority tag the ticket; a tag is a mark of context, not work.
  describe('canChangeTags (ADR-0091 §2: every agent with a role in the product, as for the topic)', () => {
    it.each([
      ['an AGENT of the owner team', helpDeskAgent, true],
      ['a SUPERVISOR outside the owner team', supervisorOutside, true],
      ['a PRODUCT_ADMIN outside the owner team', adminOutside, true],
      ['an AGENT of another team of the product (a specialist team)', specialist, true],
      ['a member of the owner team without a role in the product', agent(ADA, null, [TEAM]), false],
      ['a platform admin without a membership', tenantAdmin, false],
      ['an AGENT of another product, even in a team with the same id', agentOfAnotherProduct, false],
      ['the contact who opened the ticket: tags are internal marks', contact(CONTACT), false],
      ['a service', service, false],
      ['the system', system, false],
    ])('%s: %s', (_, actor, allowed) => {
      expect(policy.canChangeTags(actor, ticket())).toBe(allowed);
      expect(policy.canChangeTags(actor, ticket())).toBe(policy.canChangeTopic(actor, ticket()));
    });

    it('is no for a ticket in triage, whoever asks', () => {
      const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      for (const actor of [helpDeskAgent, supervisorInside, adminOutside, tenantAdmin]) expect(policy.canChangeTags(actor, triage)).toBe(false);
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
      ['a platform admin without a membership', tenantAdmin, false],
      ['an AGENT of another product, even in a team with the same id', agentOfAnotherProduct, false],
      ['the contact who opened the ticket', contact(CONTACT), false],
      ['a service', service, false],
      ['the system', system, false],
    ])('%s: %s', (_, actor, allowed) => {
      expect(policy.canDiscard(actor, ticket())).toBe(allowed);
    });

    it('is no for a ticket in triage, whoever asks: that branch belongs to the triage team, which is not built yet', () => {
      const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      for (const actor of [helpDeskAgent, supervisorInside, adminOutside, tenantAdmin]) expect(policy.canDiscard(actor, triage)).toBe(false);
    });
  });

  // ADR-0076 §1 (the rule of ADR-0066 §1): relating tickets, unrelating them and reading the related list are the owner help desk's.
  describe('canRelate (relate, unrelate and list related tickets: members of the owner team, like replying to the customer)', () => {
    it.each([
      ['an AGENT of the owner team', helpDeskAgent, true],
      ['a SUPERVISOR in the owner team', supervisorInside, true],
      ['a SUPERVISOR outside the owner team: they see the ticket, and it is not their help desk', supervisorOutside, false],
      ['a PRODUCT_ADMIN outside the owner team', adminOutside, false],
      ['an AGENT of a specialist team: an escalation does not make the list theirs', specialist, false],
      ['a member of the owner team without a role in the product', agent(ADA, null, [TEAM]), false],
      ['a platform admin without a membership', tenantAdmin, false],
      ['an AGENT of another product, even in a team with the same id', agentOfAnotherProduct, false],
      ['the contact who opened the ticket', contact(CONTACT), false],
      ['a service', service, false],
      ['the system', system, false],
    ])('%s: %s', (_, actor, allowed) => {
      expect(policy.canRelate(actor, ticket())).toBe(allowed);
    });

    it('is no for a ticket in triage, whoever asks: it has no help desk yet', () => {
      const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      for (const actor of [helpDeskAgent, supervisorInside, tenantAdmin]) expect(policy.canRelate(actor, triage)).toBe(false);
    });
  });

  // ADR-0063 §3: taking, reassigning and unassigning are one action, for every agent with a role in the product; no SUPERVISOR needed.
  describe('canAssign (every agent with a role in the product, ADR-0063)', () => {
    it.each([
      ['an AGENT of the owner team, on an unassigned ticket', helpDeskAgent, null, true],
      ['an AGENT of the owner team, on a ticket another agent has', helpDeskAgent, GRACE, true],
      ['an AGENT of another team of the product', specialist, ADA, true],
      ['a SUPERVISOR outside the team', supervisorOutside, ADA, true],
      ['a PRODUCT_ADMIN', adminOutside, null, true],
      ['a member of the owner team without a role in the product', agent(ADA, null, [TEAM]), null, false],
      ['a platform admin without a membership', tenantAdmin, null, false],
      ['an AGENT of another product', agentOfAnotherProduct, null, false],
      ['the contact who opened the ticket', contact(CONTACT), null, false],
      ['a service', service, null, false],
      ['the system', system, null, false],
    ])('%s: %s', (_, actor, current, allowed) => {
      expect(policy.canAssign(actor, ticket({ assigneeId: current }))).toBe(allowed);
    });

    it('is no for a ticket in triage, whoever asks', () => {
      const triage = ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });
      for (const actor of [helpDeskAgent, supervisorInside, adminOutside, tenantAdmin]) expect(policy.canAssign(actor, triage)).toBe(false);
    });

    // ADR-0121 §7: AssignTicket refuses a reader with ASSIGNMENT_NOT_ALLOWED only through canAssign, and Slack tells that code as "read-only access". It is
    // true only while, among the agents who read the ticket, the VIEWER is the only one canAssign refuses, whatever its teams or the current assignee.
    it('refuses, among the agents who read the ticket, only a VIEWER', () => {
      const roles: readonly ProductRole[] = ['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'];
      for (const role of roles) {
        for (const teamIds of [[], [TEAM], [SPECIALISTS]]) {
          for (const current of [null, ADA, GRACE]) {
            const actor = agent(GRACE, role, teamIds);
            const read = ticket({ assigneeId: current });
            expect(policy.canRead(actor, read)).toBe(true);
            expect({ role, teamIds, current, assign: policy.canAssign(actor, read) }).toEqual({ role, teamIds, current, assign: role !== 'VIEWER' });
          }
        }
      }
    });
  });

  // ADR-0085 §5: an automation acts with the actor of its rule, and its reach is the rule's product, never more (golden rule 9). It is no agent: every
  // agent-only write keeps refusing it, and only the writes its actions need (assignee, priority, topic, status) and reading the ticket open to it.
  describe('an AUTOMATION actor (ADR-0085 §5: only tickets of its rule\'s product)', () => {
    const RULE = '00000000-0000-7000-8000-0000000000f1';
    const automation = (productId = PRODUCT): ActorRef => ({ type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId, ruleId: RULE });
    const open = { minimumRole: null, assigneeOnly: false, teamIds: [] };
    const triage = (): Ticket => ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });

    it('works a ticket of its rule\'s product: reads it, assigns it, sets its priority and topic and moves it', () => {
      expect(policy.automates(automation(), ticket())).toBe(true);
      expect(policy.canRead(automation(), ticket())).toBe(true);
      expect(policy.canAssign(automation(), ticket({ assigneeId: ADA }))).toBe(true);
      expect(policy.canChangePriority(automation(), ticket())).toBe(true);
      expect(policy.canChangeTopic(automation(), ticket())).toBe(true);
      expect(policy.canChangeTags(automation(), ticket())).toBe(true); // ADR-0091 §5: a rule adds and removes tags
      expect(policy.canTransition(automation(), ticket(), open)).toBe(true);
    });

    it('works nothing of a ticket of another product', () => {
      const other = automation(OTHER_PRODUCT);
      expect(policy.automates(other, ticket())).toBe(false);
      expect(policy.canRead(other, ticket())).toBe(false);
      expect(policy.canAssign(other, ticket())).toBe(false);
      expect(policy.canChangePriority(other, ticket())).toBe(false);
      expect(policy.canChangeTopic(other, ticket())).toBe(false);
      expect(policy.canTransition(other, ticket(), open)).toBe(false);
    });

    it('works nothing of a ticket in triage: it has no product', () => {
      expect(policy.automates(automation(), triage())).toBe(false);
      expect(policy.canRead(automation(), triage())).toBe(false);
      expect(policy.canAssign(automation(), triage())).toBe(false);
      expect(policy.canChangePriority(automation(), triage())).toBe(false);
      expect(policy.canChangeTopic(automation(), triage())).toBe(false);
      expect(policy.canTransition(automation(), triage(), open)).toBe(false);
      expect(policy.canWorkTriage(automation())).toBe(false);
    });

    // ADR-0085 §3 via ADR-0084 §3: the use case evaluates the conditions of the edge as for anyone. An automation holds no role, is no assignee and is in no team.
    it.each([
      ['a minimum role', { ...open, minimumRole: 'AGENT' as const }],
      ['only the assignee', { ...open, assigneeOnly: true }],
      ['some teams', { ...open, teamIds: [TEAM] }],
    ])('does not take a transition that asks for %s', (_, conditions) => {
      expect(policy.canTransition(automation(), ticket({ assigneeId: ADA }), conditions)).toBe(false);
    });

    it('is no agent: it never works the ticket as one, replies to the customer, rewrites the subject, discards, relates or links a company', () => {
      expect(policy.viewerOf(automation(), ticket()).isNone()).toBe(true);
      expect(policy.workerOf(automation(), ticket()).isNone()).toBe(true);
      expect(policy.readerOf(automation(), ticket(), []).isNone()).toBe(true);
      expect(policy.canReplyToCustomer(automation(), ticket())).toBe(false);
      expect(policy.canChangeSubject(automation(), ticket())).toBe(false);
      expect(policy.canDiscard(automation(), ticket())).toBe(false);
      expect(policy.canRelate(automation(), ticket())).toBe(false);
      expect(policy.canLinkCustomerCompany(automation(), ticket())).toBe(false);
      expect(policy.listScopeOf(automation())).toBeUndefined();
    });

    it('is not what any other actor is: no agent, contact, service or the system automates a ticket', () => {
      for (const actor of [helpDeskAgent, supervisorOutside, adminOutside, tenantAdmin, contact(CONTACT), service, system]) expect(policy.automates(actor, ticket())).toBe(false);
    });
  });

  // ADR-0126 §2: an integration's actor moves the tickets of its product and leaves the fixed note of a refused change; every other branch refuses it.
  describe('an INTEGRATION actor (ADR-0126 §2: only tickets of its product, only transitions)', () => {
    const integration = (productId = PRODUCT): ActorRef => ({ type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'LINEAR', productId, connectionId: '00000000-0000-7000-8000-00000000c0c1' });
    const open = { minimumRole: null, assigneeOnly: false, teamIds: [] };
    const triage = (): Ticket => ticket({ state: { type: 'PENDING_TRIAGE' }, productId: null, ownerTeamId: null });

    it('integrates a ticket of its product and moves it through a transition that asks nothing of who moves', () => {
      expect(policy.integrates(integration(), ticket())).toBe(true);
      expect(policy.canTransition(integration(), ticket(), open)).toBe(true);
    });

    it('integrates nothing of another product, nor of a ticket in triage', () => {
      expect(policy.integrates(integration(OTHER_PRODUCT), ticket())).toBe(false);
      expect(policy.canTransition(integration(OTHER_PRODUCT), ticket(), open)).toBe(false);
      expect(policy.integrates(integration(), triage())).toBe(false);
      expect(policy.canTransition(integration(), triage(), open)).toBe(false);
      expect(policy.canWorkTriage(integration())).toBe(false);
    });

    it('integrates no ticket for a monitoring tool, which belongs to no product (ADR-0173 §6)', () => {
      const monitoring: ActorRef = { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId: '00000000-0000-7000-8000-00000000c0c2' };
      for (const one of [ticket(), triage()]) expect([policy.integrates(monitoring, one), policy.canTransition(monitoring, one, open), policy.viewerOf(monitoring, one).isNone()]).toEqual([false, false, true]);
    });

    it.each([
      ['a minimum role', { ...open, minimumRole: 'AGENT' as const }],
      ['only the assignee', { ...open, assigneeOnly: true }],
      ['some teams', { ...open, teamIds: [TEAM] }],
    ])('does not take a transition that asks for %s', (_, conditions) => {
      expect(policy.canTransition(integration(), ticket({ assigneeId: ADA }), conditions)).toBe(false);
    });

    it('is no agent and no automation: it reads, assigns, triages, replies, rewrites, discards, relates and links nothing', () => {
      const actor = integration();
      expect(policy.viewerOf(actor, ticket()).isNone()).toBe(true);
      expect(policy.workerOf(actor, ticket()).isNone()).toBe(true);
      expect(policy.readerOf(actor, ticket(), []).isNone()).toBe(true);
      expect(policy.automates(actor, ticket())).toBe(false);
      expect(policy.canRead(actor, ticket())).toBe(false);
      expect(policy.readsOnly(actor, ticket())).toBe(false);
      expect(policy.canAssign(actor, ticket())).toBe(false);
      expect(policy.canChangePriority(actor, ticket())).toBe(false);
      expect(policy.canChangeTopic(actor, ticket())).toBe(false);
      expect(policy.canChangeTags(actor, ticket())).toBe(false);
      expect(policy.canChangeCustomFields(actor, ticket())).toBe(false);
      expect(policy.canReplyToCustomer(actor, ticket())).toBe(false);
      expect(policy.canChangeSubject(actor, ticket())).toBe(false);
      expect(policy.canDiscard(actor, ticket())).toBe(false);
      expect(policy.canSuppressSatisfactionSurvey(actor, ticket())).toBe(false);
      expect(policy.canRelate(actor, ticket())).toBe(false);
      expect(policy.canLinkCustomerCompany(actor, ticket())).toBe(false);
      expect(policy.canRequestFromAnotherProduct(actor, ticket())).toBe(false);
      expect(policy.listScopeOf(actor)).toBeUndefined();
    });

    it('is not what any other actor is: no agent, contact, service, rule or the system integrates a ticket', () => {
      const rule: ActorRef = { type: 'AUTOMATION', tenantId: TEST_TENANT_ID, productId: PRODUCT, ruleId: '00000000-0000-7000-8000-0000000000f1' };
      for (const actor of [helpDeskAgent, supervisorOutside, adminOutside, tenantAdmin, contact(CONTACT), service, system, rule]) expect(policy.integrates(actor, ticket())).toBe(false);
    });
  });
});
