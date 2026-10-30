import { describe, expect, it } from 'vitest';
import { GetCompany } from '../src/contacts/application/get-company.js';
import { RenameCompany } from '../src/contacts/application/rename-company.js';
import { DeactivateAgent } from '../src/identity/application/deactivate-agent.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { RevokeApiKey } from '../src/identity/application/revoke-api-key.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { AddTeamMember } from '../src/products/application/add-team-member.js';
import { ConfigureCustomerIdentity } from '../src/products/application/configure-customer-identity.js';
import { GetProduct } from '../src/products/application/get-product.js';
import type { TenantContext } from '../src/shared/infrastructure/tenancy/tenant-context.js';
import { TENANT_CONTEXT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import type { Result } from '../src/shared/kernel/result.js';
import { AddInternalNote } from '../src/ticketing/application/add-internal-note.js';
import { AssignTicket } from '../src/ticketing/application/assign-ticket.js';
import { DiscardTicket } from '../src/ticketing/application/discard-ticket.js';
import { GetTicket } from '../src/ticketing/application/get-ticket.js';
import { twoTenantWorld } from './support/two-tenant-world.js';
import type { Tenant } from './support/two-tenant-world.js';

type Attempt = (a: Tenant, b: Tenant, actor: ActorRef) => Promise<Result<unknown, { readonly code: string }>>;

/**
 * Every use case that reads or changes something of B, attempted by an actor of A that names B's ids. `code` is what A is told: the thing does not exist for it.
 */
const ATTEMPTS: ReadonlyArray<[string, Attempt, string]> = [
  ['GetTicket', (a, b, actor) => a.app.get(GetTicket).execute({ actor, ticketId: b.ticketId }), 'TICKET_NOT_FOUND'],
  ['AddInternalNote', (a, b, actor) => a.app.get(AddInternalNote).execute({ bodyFormat: 'PLAIN', actor, ticketId: b.ticketId, body: 'Forged note' }), 'TICKET_NOT_FOUND'],
  ['AssignTicket', (a, b, actor) => a.app.get(AssignTicket).execute({ actor, ticketId: b.ticketId, assigneeId: b.bobId }), 'TICKET_NOT_FOUND'],
  ['DiscardTicket', (a, b, actor) => a.app.get(DiscardTicket).execute({ actor, ticketId: b.ticketId, reason: 'SPAM' }), 'TICKET_NOT_FOUND'],
  ['GetProduct', (a, b, actor) => a.app.get(GetProduct).execute({ actor, productId: b.productId }), 'PRODUCT_NOT_FOUND'],
  [
    'ConfigureCustomerIdentity',
    (a, b, actor) => a.app.get(ConfigureCustomerIdentity).execute({ actor, productId: b.productId, issuer: 'https://auth.forged.example.com', jwksUri: 'https://keys.forged.example.com/jwks.json' }),
    'PRODUCT_NOT_FOUND',
  ],
  ['AddTeamMember', (a, b, actor) => a.app.get(AddTeamMember).execute({ actor, teamId: b.helpDeskId, agentId: b.bobId }), 'TEAM_NOT_FOUND'],
  ['GrantProductRole', (a, b, actor) => a.app.get(GrantProductRole).execute({ actor, agentId: b.bobId, productId: b.productId, role: 'PRODUCT_ADMIN' }), 'AGENT_NOT_FOUND'],
  ['SetTenantAdmin', (a, b, actor) => a.app.get(SetTenantAdmin).execute({ actor, agentId: b.bobId, tenantAdmin: true }), 'AGENT_NOT_FOUND'],
  ['DeactivateAgent', (a, b, actor) => a.app.get(DeactivateAgent).execute({ actor, agentId: b.bossId }), 'AGENT_NOT_FOUND'],
  ['RevokeApiKey', (a, b, actor) => a.app.get(RevokeApiKey).execute({ actor, apiKeyId: b.apiKeyId }), 'API_KEY_NOT_FOUND'],
  ['GetCompany', (a, b, actor) => a.app.get(GetCompany).execute({ actor, companyId: b.companyId }), 'COMPANY_NOT_FOUND'],
  ['RenameCompany', (a, b, actor) => a.app.get(RenameCompany).execute({ actor, companyId: b.companyId, name: 'Forged' }), 'COMPANY_NOT_FOUND'],
];

/**
 * ADR-0030: an actor acts inside ONE tenant, its own, and a role or a team membership in another tenant's product means nothing, however it got onto the actor. Here the
 * actor of A is forged outright (no guard built it): B's product with PRODUCT_ADMIN, B's teams, the platform mark. Every use case runs where a guard would run it, in the
 * tenant of the actor (`TestApp.get` calls inside A, the test tenant), and is refused as if B's things did not exist; nothing of B changes.
 *
 * The policies compare product and team ids only (aggregates carry no tenant yet), so the tenant check is the tenant-scoped store: the guard stamps the request with the
 * actor's tenant and every store of that request answers only that tenant's documents.
 */
describe('a forged membership never crosses tenants (ADR-0030)', () => {
  const world = twoTenantWorld();
  const forgedAgent = (a: Tenant, b: Tenant): ActorRef => ({
    type: 'AGENT',
    tenantId: a.tenantId,
    agentId: a.bossId,
    tenantAdmin: true,
    memberships: [
      { productId: a.productId, role: 'PRODUCT_ADMIN' },
      { productId: b.productId, role: 'PRODUCT_ADMIN' },
    ],
    teamIds: [a.helpDeskId, b.helpDeskId, b.specialistsId],
  });

  it.each(ATTEMPTS)('%s: an agent of A holding B’s product role and teams is told it does not exist', async (_, attempt, code) => {
    const { a, b } = world;
    const before = await world.snapshotOf(b.tenantId);
    const result = await attempt(a, b, forgedAgent(a, b));
    expect(result.isErr() && result.unwrapErr().code).toBe(code);
    expect(await world.snapshotOf(b.tenantId)).toEqual(before);
  });

  it.each<[string, (a: Tenant, b: Tenant) => ActorRef]>([
    ['the contact who opened it, but stamped in A', (a, b) => ({ type: 'CONTACT', tenantId: a.tenantId, contactId: b.contactId, productId: b.productId, companyScope: true })],
    ['a service of B’s product, but stamped in A', (a, b) => ({ type: 'SERVICE', tenantId: a.tenantId, productId: b.productId, apiKeyId: b.apiKeyId, scopes: ['tickets:create', 'tickets:read', 'analytics:read'] })],
  ])('GetTicket: %s is told the ticket of B does not exist', async (_, actorOf) => {
    const { a, b } = world;
    const result = await a.app.get(GetTicket).execute({ actor: actorOf(a, b), ticketId: b.ticketId });
    expect(result.isErr() && result.unwrapErr().code).toBe('TICKET_NOT_FOUND');
  });

  it('the forged actor still works in its own tenant: the refusals above are the tenancy, not a broken actor', async () => {
    const { a, b } = world;
    const result = await a.app.get(GetTicket).execute({ actor: forgedAgent(a, b), ticketId: a.ticketId });
    expect(result.isOk()).toBe(true);
    // And B's own boss reads B's ticket in B: the ids are right.
    const inB = await b.app.get<TenantContext>(TENANT_CONTEXT).run(b.tenantId, () =>
      b.app.get(GetTicket).execute({ actor: { type: 'AGENT', tenantId: b.tenantId, agentId: b.bossId, tenantAdmin: true, memberships: [{ productId: b.productId, role: 'PRODUCT_ADMIN' }], teamIds: [b.helpDeskId] }, ticketId: b.ticketId }),
    );
    expect(inB.isOk()).toBe(true);
  });
});
