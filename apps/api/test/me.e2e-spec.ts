import { Logger } from '@nestjs/common';
import { TEST_TENANT_ID } from './support/tenant.js';
import { meSchema } from '@tasuke/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DeactivateAgent } from '../src/identity/application/deactivate-agent.js';
import { GrantProductRole } from '../src/identity/application/grant-product-role.js';
import { LinkAgentIdentity } from '../src/identity/application/link-agent-identity.js';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { AddTeamMember } from '../src/products/application/add-team-member.js';
import type { Connection } from 'mongoose';
import { DIRECTORY_COLLECTIONS } from '../src/shared/infrastructure/directory/directory.schema.js';
import { DIRECTORY_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { SECRET_EMAIL, SECRET_NAME, admin, adminOf, ticketingWorld } from './support/ticketing-world.js';
import { expectOk } from './support/result.js';

/**
 * "Who is calling" through the real app (ADR-0016): `GET /v1/me` answers an agent (a Tasuke access token) or a customer (the token their product signed and its
 * `product-key`), told apart by `kind`. What it says of an agent is what Tasuke Desk holds for THIS request (golden rule 9: roles, memberships and teams are never read from
 * a token); of a customer, their own name and the product of their token. No e-mail of either (golden rule 7), and an API key is neither: it is a 401.
 */
describe('who is calling through the app: GET /v1/me', () => {
  const w = ticketingWorld();
  const lines: string[] = [];

  beforeEach(() => {
    lines.length = 0;
    const record = (message: unknown): void => void lines.push(String(message));
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) vi.spyOn(Logger.prototype, level).mockImplementation(record);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const me = (headers: Record<string, string>) => w.as(w.http.get('/v1/me'), headers);

  describe('an agent', () => {
    it('says who they are, their role in each product and their teams, as the contract says', async () => {
      const res = await me(w.agent(w.ada)).expect(200);
      expect(meSchema.parse(res.body)).toEqual(res.body);
      expect(res.body).toEqual({
        kind: 'AGENT',
        id: w.ada,
        displayName: 'Ada Lovelace',
        platformAdmin: false,
        bulletinPublisher: false,
        privacyOfficer: false,
        active: true,
        memberships: [{ productId: w.productA, role: 'AGENT' }],
        knowledgeMemberships: [],
        teamIds: [w.helpDeskA],
        // Q7 (ADR-0030): the organization of the agent; in single mode the default one, under its default name.
        tenant: { id: TEST_TENANT_ID, slug: 'default', name: 'Default organization', tasuCategory: 'general' },
        // ADR-0102 §8: the initials and the default preferences until the agent chooses.
        avatar: null,
        preferences: { theme: 'system', locale: null, timeZone: null, inboxDensity: 'comfortable', inboxLayout: 'table', initialView: null, slaTimeFormat: 'relative', notifications: {} },
      });
    });

    it('says a supervisor in no team, an agent of another product and a platform admin without a membership as what they are', async () => {
      expect((await me(w.agent(w.sam)).expect(200)).body).toMatchObject({ kind: 'AGENT', id: w.sam, memberships: [{ productId: w.productA, role: 'SUPERVISOR' }], teamIds: [] });
      expect((await me(w.agent(w.bob)).expect(200)).body).toMatchObject({ kind: 'AGENT', id: w.bob, memberships: [{ productId: w.productB, role: 'AGENT' }] });
      expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true }));
      expect((await me(w.agent(w.root)).expect(200)).body).toMatchObject({ kind: 'AGENT', id: w.root, platformAdmin: true, memberships: [], teamIds: [] });
    });

    // Golden rule 9: the token proves who the agent is and nothing else, so a change of roles or teams applies at once, with the same token.
    it('says what Tasuke holds NOW, with the same token: a role granted and a team joined are there at the next call', async () => {
      const before = (await me(w.agent(w.ada)).expect(200)).body as { memberships: unknown[]; teamIds: string[] };
      expect([before.memberships.length, before.teamIds.length]).toEqual([1, 1]);
      expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: w.ada, productId: w.productB, role: 'SUPERVISOR' }));
      const specialists = fromBinary((await w.connection.collection('teams').findOne({ name: 'Facturación' }))?.['_id'] as never);
      expectOk(await w.app.get(AddTeamMember).execute({ actor: adminOf(w.productA), teamId: specialists, agentId: w.ada }));
      const after = (await me(w.agent(w.ada)).expect(200)).body as { memberships: Array<{ productId: string; role: string }>; teamIds: string[] };
      expect(after.memberships).toEqual([{ productId: w.productA, role: 'AGENT' }, { productId: w.productB, role: 'SUPERVISOR' }]);
      expect([...after.teamIds].sort()).toEqual([specialists, w.helpDeskA].sort());
    });

    it('says nothing personal: no e-mail, no subject at a provider, in the answer or in a log line', async () => {
      const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Canary Agent', email: 'canary.agent@example.test' }));
      expectOk(await w.app.get(LinkAgentIdentity).execute({ actor: admin, agentId, provider: 'google', subject: 'subject-canary-must-never-leak' }));
      const token = (await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken;
      const res = await me({ Authorization: `Bearer ${token}` }).expect(200);
      expect(res.body).toMatchObject({ kind: 'AGENT', id: agentId, displayName: 'Canary Agent' });
      expect(JSON.stringify([res.body, lines])).not.toMatch(/canary\.agent@example|subject-canary-must-never-leak|google/);
    });

    it('is refused once the agent is deactivated, with the same token: the generic 401', async () => {
      await me(w.agent(w.ada)).expect(200);
      expectOk(await w.app.get(DeactivateAgent).execute({ actor: admin, agentId: w.ada }));
      expect(w.problem(await me(w.agent(w.ada)).expect(401))).toMatchObject({ code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed' });
    });

    // Q7, ADR-0030 §3: a token whose organization the global directory no longer holds (the operator removed it) proves nobody: the same generic 401 problem as any
    // bad credential, with its Bearer challenge, naming no organization; the reason is for the log only.
    it('is the generic 401, naming no organization, once the directory no longer holds the organization of the token', async () => {
      const tenants = w.app.get<Connection>(DIRECTORY_CONNECTION).collection(DIRECTORY_COLLECTIONS.tenants);
      const removed = await tenants.findOne({ _id: toBinary(TEST_TENANT_ID) });
      expect(removed).not.toBeNull();
      await tenants.deleteOne({ _id: toBinary(TEST_TENANT_ID) as never });
      try {
        const res = await me(w.agent(w.ada)).expect(401);
        expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
        expect(res.headers['www-authenticate']).toBe('Bearer');
        expect(w.problem(res)).toMatchObject({ code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed', status: 401 });
        expect(JSON.stringify(res.body)).not.toMatch(new RegExp(`${TEST_TENANT_ID}|default|Default organization|tenant`, 'i'));
        expect(lines.some((line) => line.includes('agent_auth_failed reason=UNKNOWN_TENANT'))).toBe(true);
      } finally {
        await tenants.insertOne(removed as never); // the rest of the file runs in it
      }
      await me(w.agent(w.ada)).expect(200);
    });
  });

  describe('a customer', () => {
    it('says who they are (their own name) and the product of their token, as the contract says, and no e-mail', async () => {
      const res = await me(await w.customer()).expect(200);
      expect(meSchema.parse(res.body)).toEqual(res.body);
      const contact = await w.connection.collection('contacts').findOne({});
      expect(res.body).toEqual({ kind: 'CONTACT', id: fromBinary(contact?.['_id'] as never), displayName: SECRET_NAME, productId: w.productA }); // never the organization (Q7)
      expect(JSON.stringify(res.body)).not.toContain(SECRET_EMAIL);
      expect(JSON.stringify(lines)).not.toContain(SECRET_EMAIL);
    });

    it('says the product of THEIR token: contacts are global (ADR-0032), so the same person signed by another product is the same contact, in that product', async () => {
      const [a, b] = [(await me(await w.customer()).expect(200)).body as { id: string; productId: string }, (await me(await w.customer({}, w.productB, 'B')).expect(200)).body as { id: string; productId: string }];
      expect([a.productId, b.productId]).toEqual([w.productA, w.productB]);
      expect(b.id).toBe(a.id); // the same address: one contact with an identity in each product
    });

    it('is a 503 when the key set of the product cannot be fetched, like every route of the customer', async () => {
      w.takeKeysDown();
      const res = await me(await w.customer()).expect(503);
      expect(res.headers['retry-after']).toBeDefined();
      expect(w.problem(res).code).toBe('CUSTOMER_IDENTITY_UNAVAILABLE');
    });
  });

  // Golden rule 10: the three kinds of credential are never interchangeable. The header that is present says which one to ask: `product-key` is the customer's.
  describe('who is not a person', () => {
    it('refuses an API key (a 401), whatever its scopes, and no credentials', async () => {
      await me(w.service(w.serviceKeyA)).expect(401);
      await me(w.service(w.readOnlyKeyA)).expect(401);
      await w.http.get('/v1/me').expect(401);
    });

    it('refuses an agent token sent with a product-key (a 401): it is not a customer\'s token, and a customer token without one is not an agent\'s', async () => {
      // Not interchangeable (golden rule 10): each door refuses with its own constant code (the customer's when a product-key is sent, the agent's when none is), and neither says what the token was.
      const asCustomer = await me({ ...w.agent(w.ada), 'product-key': w.productA }).expect(401);
      expect(w.problem(asCustomer)).toMatchObject({ status: 401, code: 'CUSTOMER_AUTHENTICATION_FAILED', detail: 'Authentication failed' });
      const { Authorization } = await w.customer();
      const asAgent = await me({ Authorization: Authorization as string }).expect(401);
      expect(w.problem(asAgent)).toMatchObject({ status: 401, code: 'AUTHENTICATION_FAILED', detail: 'Authentication failed' });
    });

    it('refuses a token that is not one', async () => {
      await me({ Authorization: 'Bearer not.a.token' }).expect(401);
      await me({ Authorization: 'Basic abc' }).expect(401);
    });
  });
});
