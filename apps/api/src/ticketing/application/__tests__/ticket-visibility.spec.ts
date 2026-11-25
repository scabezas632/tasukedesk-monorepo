import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../test/support/result.js';
import type { ActorRef, ProductMembership, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Ticket } from '../../domain/ticket.js';
import { TicketNumber } from '../../domain/ticket-number.js';
import { TicketAccessPolicy } from '../ticket-access.policy.js';
import { canSeeInScope } from '../ticket-visibility.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const PRODUCT_A = '00000000-0000-7000-8000-0000000000aa';
const PRODUCT_B = '00000000-0000-7000-8000-0000000000bb';
const PRODUCT_C = '00000000-0000-7000-8000-0000000000cc';
const TEAM_1 = '00000000-0000-7000-8000-0000000000b1';
const TEAM_2 = '00000000-0000-7000-8000-0000000000b2';
const TEAM_3 = '00000000-0000-7000-8000-0000000000b3';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ticketOf = (productId: string, ownerTeamId: string): Ticket =>
  expectOk(
    Ticket.open(
      {
        number: expectOk(TicketNumber.of('IBU', 1)),
        productId,
        ownerTeamId,
        statusId: STATUS,
        workflowVersion: 1,
        source: 'API',
        contactId: CONTACT,
        contact: { displayName: 'Jane', email: 'jane@acme.example.com', companyId: null },
        firstMessageId: contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }).nextId(),
        firstMessageBody: 'My invoice is wrong',
      },
      contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }),
    ),
  );
const agent = (memberships: readonly ProductMembership[], teamIds: readonly string[]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships, teamIds });
const role = (productId: string, r: ProductRole): ProductMembership => ({ productId, role: r });

/**
 * The scope of a list is the reading rule (`readerOf` without an escalation, ADR-0063 §1) written as data so that a query can apply it (no post-filtering: what an agent may not see is never read).
 * Two statements of one rule can drift, so this is the gate: for every actor and every ticket, the scope lets through exactly the tickets
 * the policy shows to an agent.
 */
describe('the visibility scope of a ticket list (ADR-0017, ADR-0025)', () => {
  const policy = new TicketAccessPolicy();
  const actors: Array<[string, ActorRef]> = [
    ['an AGENT of team 1 in A', agent([role(PRODUCT_A, 'AGENT')], [TEAM_1])],
    ['an AGENT of teams 1 and 2 in A', agent([role(PRODUCT_A, 'AGENT')], [TEAM_1, TEAM_2])],
    ['an AGENT in A and in B, of team 1 only', agent([role(PRODUCT_A, 'AGENT'), role(PRODUCT_B, 'AGENT')], [TEAM_1])],
    ['a SUPERVISOR in A with no team', agent([role(PRODUCT_A, 'SUPERVISOR')], [])],
    ['a SUPERVISOR in A, of team 3', agent([role(PRODUCT_A, 'SUPERVISOR')], [TEAM_3])],
    ['a PRODUCT_ADMIN in B with no team', agent([role(PRODUCT_B, 'PRODUCT_ADMIN')], [])],
    ['a SUPERVISOR in A and an AGENT in B, of team 2', agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'AGENT')], [TEAM_2])],
    ['a member of team 1 with no role in any product', agent([], [TEAM_1])],
    ['a platform admin without a membership', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] }],
    ['an AGENT of a product that has no ticket here', agent([role(PRODUCT_C, 'AGENT')], [TEAM_1, TEAM_2, TEAM_3])],
    // ADR-0121 §2: the read-only VIEWER sees every ticket of its product, with no team and no portfolio
    ['a VIEWER in A with no team', agent([role(PRODUCT_A, 'VIEWER')], [])],
    ['a VIEWER in A and an AGENT in B, of team 2', agent([role(PRODUCT_A, 'VIEWER'), role(PRODUCT_B, 'AGENT')], [TEAM_2])],
  ];
  const tickets = [PRODUCT_A, PRODUCT_B].flatMap((p) => [TEAM_1, TEAM_2, TEAM_3].map((t) => [`product ${p === PRODUCT_A ? 'A' : 'B'}, team ${t.slice(-1)}`, ticketOf(p, t)] as const));

  it.each(actors.flatMap(([who, actor]) => tickets.map(([which, ticket]) => [who, which, actor, ticket] as const)))('%s, ticket of %s: the scope and the policy agree', (_, __, actor, ticket) => {
    const scope = policy.listScopeOf(actor);
    const seesIt = policy.readerOf(actor, ticket, []).match({ Some: (reader) => reader === 'AGENT' || reader === 'PRODUCT_AGENT', None: () => false });
    expect(scope !== undefined && canSeeInScope(scope, { productId: ticket.productId, ownerTeamId: ticket.ownerTeamId })).toBe(seesIt);
  });

  it('has no scope for whoever is not an agent: a list is for agents', () => {
    const others: ActorRef[] = [
      { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, productId: PRODUCT_A, companyScope: false },
      { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT_A, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:read'] },
      { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'scheduler' },
    ];
    for (const actor of others) expect(policy.listScopeOf(actor)).toBeUndefined();
  });

  it('writes the scope as every product where the agent has a role seen whole (ADR-0063), the same products, and their teams', () => {
    expect(policy.listScopeOf(agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'AGENT'), role(PRODUCT_C, 'PRODUCT_ADMIN')], [TEAM_2]))).toEqual({
      wholeProductIds: [PRODUCT_A, PRODUCT_B, PRODUCT_C],
      memberProductIds: [PRODUCT_A, PRODUCT_B, PRODUCT_C],
      teamIds: [TEAM_2],
    });
  });

  it('sees nothing in a ticket without a product or an owner team (triage), whatever the scope', () => {
    const everything = { wholeProductIds: [PRODUCT_A], memberProductIds: [PRODUCT_A], teamIds: [TEAM_1] };
    expect(canSeeInScope(everything, { productId: null, ownerTeamId: null })).toBe(false);
    expect(canSeeInScope(everything, { productId: PRODUCT_A, ownerTeamId: null })).toBe(false); // the policy asks for the owner team of the ticket: one without it is nobody's
  });
});
