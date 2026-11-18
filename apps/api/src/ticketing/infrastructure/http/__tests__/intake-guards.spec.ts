import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CONTACT_ACTOR_KEY } from '../../../../contacts/infrastructure/http/contact-auth.guard.js';
import { GROUP_KEY_HEADER, PRODUCT_KEY_HEADER } from '../../../../contacts/infrastructure/http/product-key.header.js';
import { AGENT_ACTOR_KEY } from '../../../../identity/infrastructure/http/agent-auth.guard.js';
import { SERVICE_ACTOR_KEY } from '../../../../identity/infrastructure/http/api-key.guard.js';
import { API_KEY_HEADER } from '../../../../identity/infrastructure/http/api-key.header.js';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { AuthenticationFailedError } from '../../../../identity/domain/identity.errors.js';
import { ContactOrAgentGuard, ServiceOrContactGuard, ticketActorOf } from '../intake-guards.js';
import { TEST_TENANT_ID } from '../../../../../test/support/tenant.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const service: ActorRef = { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:create'] };
const contact: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000c9', productId: PRODUCT, companyScope: false };
const GROUP = '00000000-0000-7000-8000-0000000000ab';
const groupContact: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: '00000000-0000-7000-8000-0000000000c9', groupId: GROUP, companyScope: false };
const agent: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000e1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };

/** A request as the framework hands it over. Node lower-cases the names of the headers; each inner guard leaves its actor under the key its own file exports. */
type Request = { headers: Record<string, string> } & Record<string, unknown>;
const contextOf = (request: Request): ExecutionContext => ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;
const KEY = { service: SERVICE_ACTOR_KEY, contact: CONTACT_ACTOR_KEY, agent: AGENT_ACTOR_KEY } as const;
/** An inner guard that authenticates by leaving `actor` under the key of its mechanism (or by failing, denying, or saying yes without leaving an actor). */
const innerGuard = (key: (typeof KEY)[keyof typeof KEY], actor: ActorRef | 'fails' | 'denies' | 'forgets') => ({
  canActivate: vi.fn((context: ExecutionContext) => {
    if (actor === 'fails') throw new DomainProblemException(new AuthenticationFailedError('MISSING_CREDENTIALS'));
    if (actor === 'denies') return Promise.resolve(false);
    if (actor !== 'forgets') context.switchToHttp().getRequest<Request>()[key] = actor;
    return Promise.resolve(true);
  }),
});

describe('the guards that choose the mechanism of a route that two kinds of caller share (golden rules 3, 9, 10)', () => {
  it('names the headers it chooses by the way the guards that own them do (the wire names the SDK and the widget send)', () => {
    expect([API_KEY_HEADER, PRODUCT_KEY_HEADER, GROUP_KEY_HEADER]).toEqual(['X-API-Key', 'product-key', 'group-key']);
  });

  describe('ServiceOrContactGuard (POST /v1/tickets: a product backend with an API key, or a customer through the widget)', () => {
    const guards = (service_: ReturnType<typeof innerGuard>, contact_: ReturnType<typeof innerGuard>) => new ServiceOrContactGuard(service_ as never, contact_ as never);

    it('authenticates with the API key guard when the request carries an X-API-Key header, and only with it', async () => {
      const [byKey, byToken] = [innerGuard(KEY.service, service), innerGuard(KEY.contact, contact)];
      const request: Request = { headers: { [API_KEY_HEADER.toLowerCase()]: 'tsk_x' } };
      expect(await guards(byKey, byToken).canActivate(contextOf(request))).toBe(true);
      expect(byKey.canActivate).toHaveBeenCalledTimes(1);
      expect(byToken.canActivate).not.toHaveBeenCalled();
      expect(ticketActorOf(request)).toBe(service);
    });

    it('authenticates the customer when there is no X-API-Key header, and only so', async () => {
      const [byKey, byToken] = [innerGuard(KEY.service, service), innerGuard(KEY.contact, contact)];
      const request: Request = { headers: { [PRODUCT_KEY_HEADER.toLowerCase()]: PRODUCT, authorization: 'Bearer a.b.c' } };
      expect(await guards(byKey, byToken).canActivate(contextOf(request))).toBe(true);
      expect(byToken.canActivate).toHaveBeenCalledTimes(1);
      expect(byKey.canActivate).not.toHaveBeenCalled();
      expect(ticketActorOf(request)).toBe(contact);
    });

    it('takes the key path when both are present: a key is judged as a key (it is refused from a browser), never as a token', async () => {
      const [byKey, byToken] = [innerGuard(KEY.service, 'fails'), innerGuard(KEY.contact, contact)];
      const headers = { [API_KEY_HEADER.toLowerCase()]: 'tsk_x', [PRODUCT_KEY_HEADER.toLowerCase()]: PRODUCT, authorization: 'Bearer a.b.c' };
      await expect(guards(byKey, byToken).canActivate(contextOf({ headers }))).rejects.toBeInstanceOf(DomainProblemException);
      expect(byToken.canActivate).not.toHaveBeenCalled();
    });

    it('lets the failure of the guard it chose reach the client as it is, leaving no actor', async () => {
      const request: Request = { headers: {} };
      await expect(guards(innerGuard(KEY.service, service), innerGuard(KEY.contact, 'fails')).canActivate(contextOf(request))).rejects.toBeInstanceOf(DomainProblemException);
      expect(() => ticketActorOf(request)).toThrow();
    });

    it('does not authenticate when the chosen guard says no', async () => {
      const request: Request = { headers: {} };
      expect(await guards(innerGuard(KEY.service, service), innerGuard(KEY.contact, 'denies')).canActivate(contextOf(request))).toBe(false);
      expect(() => ticketActorOf(request)).toThrow();
    });

    // Every guard that says yes has left an actor: a route that goes on without one would run a use case with nobody to authorize.
    it.each([
      ['an API key guard', { [API_KEY_HEADER.toLowerCase()]: 'tsk_x' }],
      ['a customer guard', {}],
    ])('refuses to let the request through when %s said yes without leaving an actor', async (_, headers) => {
      const request: Request = { headers };
      await expect(guards(innerGuard(KEY.service, 'forgets'), innerGuard(KEY.contact, 'forgets')).canActivate(contextOf(request))).rejects.toThrow('left no actor');
      expect(() => ticketActorOf(request)).toThrow();
    });
  });

  describe('ContactOrAgentGuard (GET /v1/tickets/:id: the customer who owns the ticket, or an agent of the product)', () => {
    const guards = (contact_: ReturnType<typeof innerGuard>, agent_: ReturnType<typeof innerGuard>) => new ContactOrAgentGuard(contact_ as never, agent_ as never);

    it('authenticates a customer when the request names a product with `product-key`, and only so', async () => {
      const [byToken, byAgent] = [innerGuard(KEY.contact, contact), innerGuard(KEY.agent, agent)];
      const request: Request = { headers: { [PRODUCT_KEY_HEADER.toLowerCase()]: PRODUCT } };
      expect(await guards(byToken, byAgent).canActivate(contextOf(request))).toBe(true);
      expect(byAgent.canActivate).not.toHaveBeenCalled();
      expect(ticketActorOf(request)).toBe(contact);
    });

    // ADR-0116 §2: a group's widget names its group with `group-key`; it is a customer's request too, and both keys at once go to the customer guard, which refuses them.
    it.each([
      ['a group with `group-key`', { [GROUP_KEY_HEADER.toLowerCase()]: GROUP }],
      ['both a product and a group', { [PRODUCT_KEY_HEADER.toLowerCase()]: PRODUCT, [GROUP_KEY_HEADER.toLowerCase()]: GROUP }],
    ])('authenticates a customer when the request names %s, and only so', async (_, headers) => {
      const [byToken, byAgent] = [innerGuard(KEY.contact, groupContact), innerGuard(KEY.agent, agent)];
      const request: Request = { headers };
      expect(await guards(byToken, byAgent).canActivate(contextOf(request))).toBe(true);
      expect(byToken.canActivate).toHaveBeenCalledOnce();
      expect(byAgent.canActivate).not.toHaveBeenCalled();
      expect(ticketActorOf(request)).toBe(groupContact);
    });

    it('authenticates an agent otherwise, and only so', async () => {
      const [byToken, byAgent] = [innerGuard(KEY.contact, contact), innerGuard(KEY.agent, agent)];
      const request: Request = { headers: { authorization: 'Bearer a.b.c' } };
      expect(await guards(byToken, byAgent).canActivate(contextOf(request))).toBe(true);
      expect(byToken.canActivate).not.toHaveBeenCalled();
      expect(ticketActorOf(request)).toBe(agent);
    });

    it('lets the failure of the guard it chose reach the client, and a token for the other mechanism fails there, not here', async () => {
      await expect(guards(innerGuard(KEY.contact, 'fails'), innerGuard(KEY.agent, agent)).canActivate(contextOf({ headers: { [PRODUCT_KEY_HEADER.toLowerCase()]: PRODUCT } }))).rejects.toBeInstanceOf(DomainProblemException);
      await expect(guards(innerGuard(KEY.contact, contact), innerGuard(KEY.agent, 'fails')).canActivate(contextOf({ headers: {} }))).rejects.toBeInstanceOf(DomainProblemException);
    });

    it('does not authenticate when the chosen guard says no', async () => {
      const request: Request = { headers: { [PRODUCT_KEY_HEADER.toLowerCase()]: PRODUCT } };
      expect(await guards(innerGuard(KEY.contact, 'denies'), innerGuard(KEY.agent, agent)).canActivate(contextOf(request))).toBe(false);
      expect(() => ticketActorOf(request)).toThrow();
    });

    it.each([
      ['a customer guard', { [PRODUCT_KEY_HEADER.toLowerCase()]: PRODUCT }],
      ['an agent guard', {}],
    ])('refuses to let the request through when %s said yes without leaving an actor', async (_, headers) => {
      const request: Request = { headers };
      await expect(guards(innerGuard(KEY.contact, 'forgets'), innerGuard(KEY.agent, 'forgets')).canActivate(contextOf(request))).rejects.toThrow('left no actor');
      expect(() => ticketActorOf(request)).toThrow();
    });
  });

  it('refuses to hand over an actor on a route that no guard of these protected', () => {
    expect(() => ticketActorOf({ headers: {} })).toThrow(/without/);
  });
});
