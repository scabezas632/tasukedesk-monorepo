import type { ExecutionContext } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { DomainProblemException } from '../../../../shared/infrastructure/http/problem-exceptions.js';
import type { ActorRef } from '../../../../shared/kernel/actor-ref.js';
import { AuthenticationFailedError } from '../../../../identity/domain/identity.errors.js';
import { ContactOrAgentGuard, ServiceOrContactGuard, ticketActorOf } from '../intake-guards.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const service: ActorRef = { type: 'SERVICE', productId: PRODUCT, apiKeyId: '00000000-0000-7000-8000-0000000000a9', scopes: ['tickets:create'] };
const contact: ActorRef = { type: 'CONTACT', contactId: '00000000-0000-7000-8000-0000000000c9', productId: PRODUCT, companyScope: false };
const agent: ActorRef = { type: 'AGENT', agentId: '00000000-0000-7000-8000-0000000000e1', platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [] };

/** A request as the framework hands it over; each inner guard leaves its actor under its own key (see its file), as the real ones do. */
type Request = { headers: Record<string, string>; tasukeService?: ActorRef; tasukeContact?: ActorRef; tasukeActor?: ActorRef };
const contextOf = (request: Request): ExecutionContext => ({ switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;
/** An inner guard that authenticates by leaving `actor` under `key` (or by failing). */
const innerGuard = (key: 'tasukeService' | 'tasukeContact' | 'tasukeActor', actor: ActorRef | 'fails' | 'denies') => ({
  canActivate: vi.fn((context: ExecutionContext) => {
    if (actor === 'fails') throw new DomainProblemException(new AuthenticationFailedError('MISSING_CREDENTIALS'));
    if (actor === 'denies') return Promise.resolve(false);
    context.switchToHttp().getRequest<Request>()[key] = actor;
    return Promise.resolve(true);
  }),
});

describe('the guards that choose the mechanism of a route that two kinds of caller share (golden rules 3, 9, 10)', () => {
  describe('ServiceOrContactGuard (POST /v1/tickets: a product backend with an API key, or a customer through the widget)', () => {
    const guards = (service_: ReturnType<typeof innerGuard>, contact_: ReturnType<typeof innerGuard>) => new ServiceOrContactGuard(service_ as never, contact_ as never);

    it('authenticates with the API key guard when the request carries an X-API-Key header, and only with it', async () => {
      const [byKey, byToken] = [innerGuard('tasukeService', service), innerGuard('tasukeContact', contact)];
      const request: Request = { headers: { 'x-api-key': 'tsk_x' } };
      expect(await guards(byKey, byToken).canActivate(contextOf(request))).toBe(true);
      expect(byKey.canActivate).toHaveBeenCalledTimes(1);
      expect(byToken.canActivate).not.toHaveBeenCalled();
      expect(ticketActorOf(request)).toBe(service);
    });

    it('authenticates the customer when there is no X-API-Key header, and only so', async () => {
      const [byKey, byToken] = [innerGuard('tasukeService', service), innerGuard('tasukeContact', contact)];
      const request: Request = { headers: { 'product-key': PRODUCT, authorization: 'Bearer a.b.c' } };
      expect(await guards(byKey, byToken).canActivate(contextOf(request))).toBe(true);
      expect(byToken.canActivate).toHaveBeenCalledTimes(1);
      expect(byKey.canActivate).not.toHaveBeenCalled();
      expect(ticketActorOf(request)).toBe(contact);
    });

    it('takes the key path when both are present: a key is judged as a key (it is refused from a browser), never as a token', async () => {
      const [byKey, byToken] = [innerGuard('tasukeService', 'fails'), innerGuard('tasukeContact', contact)];
      await expect(guards(byKey, byToken).canActivate(contextOf({ headers: { 'x-api-key': 'tsk_x', 'product-key': PRODUCT, authorization: 'Bearer a.b.c' } }))).rejects.toBeInstanceOf(DomainProblemException);
      expect(byToken.canActivate).not.toHaveBeenCalled();
    });

    it('lets the failure of the guard it chose reach the client as it is, leaving no actor', async () => {
      const request: Request = { headers: {} };
      await expect(guards(innerGuard('tasukeService', service), innerGuard('tasukeContact', 'fails')).canActivate(contextOf(request))).rejects.toBeInstanceOf(DomainProblemException);
      expect(() => ticketActorOf(request)).toThrow();
    });

    it('does not authenticate when the chosen guard says no', async () => {
      const request: Request = { headers: {} };
      expect(await guards(innerGuard('tasukeService', service), innerGuard('tasukeContact', 'denies')).canActivate(contextOf(request))).toBe(false);
      expect(() => ticketActorOf(request)).toThrow();
    });
  });

  describe('ContactOrAgentGuard (GET /v1/tickets/:id: the customer who owns the ticket, or an agent of the product)', () => {
    const guards = (contact_: ReturnType<typeof innerGuard>, agent_: ReturnType<typeof innerGuard>) => new ContactOrAgentGuard(contact_ as never, agent_ as never);

    it('authenticates a customer when the request names a product with `product-key`, and only so', async () => {
      const [byToken, byAgent] = [innerGuard('tasukeContact', contact), innerGuard('tasukeActor', agent)];
      const request: Request = { headers: { 'product-key': PRODUCT } };
      expect(await guards(byToken, byAgent).canActivate(contextOf(request))).toBe(true);
      expect(byAgent.canActivate).not.toHaveBeenCalled();
      expect(ticketActorOf(request)).toBe(contact);
    });

    it('authenticates an agent otherwise, and only so', async () => {
      const [byToken, byAgent] = [innerGuard('tasukeContact', contact), innerGuard('tasukeActor', agent)];
      const request: Request = { headers: { authorization: 'Bearer a.b.c' } };
      expect(await guards(byToken, byAgent).canActivate(contextOf(request))).toBe(true);
      expect(byToken.canActivate).not.toHaveBeenCalled();
      expect(ticketActorOf(request)).toBe(agent);
    });

    it('lets the failure of the guard it chose reach the client, and a token for the other mechanism fails there, not here', async () => {
      await expect(guards(innerGuard('tasukeContact', 'fails'), innerGuard('tasukeActor', agent)).canActivate(contextOf({ headers: { 'product-key': PRODUCT } }))).rejects.toBeInstanceOf(DomainProblemException);
      await expect(guards(innerGuard('tasukeContact', contact), innerGuard('tasukeActor', 'fails')).canActivate(contextOf({ headers: {} }))).rejects.toBeInstanceOf(DomainProblemException);
    });
  });

  it('refuses to hand over an actor on a route that no guard of these protected', () => {
    expect(() => ticketActorOf({ headers: {} })).toThrow(/without/);
  });
});
