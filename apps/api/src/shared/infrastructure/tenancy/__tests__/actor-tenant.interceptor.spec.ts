import type { CallHandler, ExecutionContext } from '@nestjs/common';
import { lastValueFrom, of } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { CONTACT_ACTOR_KEY } from '../../../../contacts/infrastructure/http/contact-auth.guard.js';
import { AGENT_ACTOR_KEY } from '../../../../identity/infrastructure/http/agent-auth.guard.js';
import { SERVICE_ACTOR_KEY } from '../../../../identity/infrastructure/http/api-key.guard.js';
import type { ActorRef } from '../../../kernel/actor-ref.js';
import type { TenantId } from '../../../kernel/tenant-id.js';
import { TenantIsolationError } from '../../persistence/tenant-scoped-collection.js';
import { ActorTenantInterceptor, REQUEST_ACTOR_KEY_PREFIX } from '../actor-tenant.interceptor.js';
import { TenantContext, TenantContextError } from '../tenant-context.js';

const agentOf = (tenantId: TenantId): ActorRef => ({ type: 'AGENT', tenantId, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [], teamIds: [] });
const serviceOf = (tenantId: TenantId): ActorRef => ({ type: 'SERVICE', tenantId, apiKeyId: '00000000-0000-7000-8000-0000000000b1', productId: '00000000-0000-7000-8000-0000000000c1', scopes: [] }) as unknown as ActorRef;
const contactOf = (tenantId: TenantId): ActorRef =>
  ({ type: 'CONTACT', tenantId, contactId: '00000000-0000-7000-8000-0000000000d1', productId: '00000000-0000-7000-8000-0000000000c1', companyScope: false }) as unknown as ActorRef;
const systemOf = (tenantId: TenantId): ActorRef => ({ type: 'SYSTEM', tenantId, reason: 'scheduler' });
/** No guard authenticates a SYSTEM actor today; a future one (the scheduler over HTTP, say) would leave it under a key with the prefix, like this. */
const SYSTEM_ACTOR_KEY = `${REQUEST_ACTOR_KEY_PREFIX}System`;
/** Nor an AUTOMATION actor (ADR-0085 §5): rules run from events and the scheduler. If one ever reached a request, its tenant would be checked like any other. */
const automationOf = (tenantId: TenantId): ActorRef => ({ type: 'AUTOMATION', tenantId, productId: '00000000-0000-7000-8000-0000000000c1', ruleId: '00000000-0000-7000-8000-0000000000f1' });
const AUTOMATION_ACTOR_KEY = `${REQUEST_ACTOR_KEY_PREFIX}Automation`;
/** Nor an INTEGRATION actor (ADR-0126 §1): built in the integration's context from its connection, never by a guard. Its tenant would be checked too. */
const integrationOf = (tenantId: TenantId): ActorRef => ({ type: 'INTEGRATION', tenantId, integration: 'LINEAR', productId: '00000000-0000-7000-8000-0000000000c1', connectionId: '00000000-0000-7000-8000-00000000c0c1' });
const INTEGRATION_ACTOR_KEY = `${REQUEST_ACTOR_KEY_PREFIX}Integration`;

const httpContext = (request: Record<string, unknown>): ExecutionContext =>
  ({ getType: () => 'http', switchToHttp: () => ({ getRequest: () => request }) }) as unknown as ExecutionContext;
const handler: CallHandler = { handle: () => of('handled') };

/**
 * ADR-0030, tenant before product, at the HTTP edge: read use cases never build a DomainContext, so the factory's check does not reach them. After the guards and
 * before any handler, an actor a guard left on the request must belong to the tenant the request was stamped with, for reads and writes alike. Fails closed.
 */
describe('ActorTenantInterceptor', () => {
  const tenants = new TenantContext();
  const interceptor = new ActorTenantInterceptor(tenants);
  const intercept = (request: Record<string, unknown>) => lastValueFrom(interceptor.intercept(httpContext(request), handler));

  it.each([
    ['an agent', AGENT_ACTOR_KEY, agentOf],
    ['a service', SERVICE_ACTOR_KEY, serviceOf],
    ['a contact', CONTACT_ACTOR_KEY, contactOf],
    ['a system actor', SYSTEM_ACTOR_KEY, systemOf],
    ['an automation actor', AUTOMATION_ACTOR_KEY, automationOf],
    ['an integration actor', INTEGRATION_ACTOR_KEY, integrationOf],
  ])('lets %s of the stamped tenant through', async (_, key, actorOf) => {
    expect(await tenants.run(TEST_TENANT_ID, () => intercept({ [key]: actorOf(TEST_TENANT_ID) }))).toBe('handled');
  });

  it.each([
    ['an agent', AGENT_ACTOR_KEY, agentOf],
    ['a service', SERVICE_ACTOR_KEY, serviceOf],
    ['a contact', CONTACT_ACTOR_KEY, contactOf],
    ['a system actor', SYSTEM_ACTOR_KEY, systemOf],
    ['an automation actor', AUTOMATION_ACTOR_KEY, automationOf],
    ['an integration actor', INTEGRATION_ACTOR_KEY, integrationOf],
  ])('refuses %s of another tenant than the stamped one, before the handler runs', (_, key, actorOf) => {
    let ran = false;
    const spy: CallHandler = { handle: () => ((ran = true), of('handled')) };
    expect(() => tenants.run(TEST_TENANT_ID, () => interceptor.intercept(httpContext({ [key]: actorOf(OTHER_TENANT_ID) }), spy))).toThrow(TenantIsolationError);
    expect(ran).toBe(false);
  });

  it('refuses when any of two actors on the request belongs to another tenant', () => {
    const request = { [AGENT_ACTOR_KEY]: agentOf(TEST_TENANT_ID), [SERVICE_ACTOR_KEY]: serviceOf(OTHER_TENANT_ID) };
    expect(() => tenants.run(TEST_TENANT_ID, () => interceptor.intercept(httpContext(request), handler))).toThrow(TenantIsolationError);
  });

  it('fails closed when a guard left an actor but no tenant was stamped', () => {
    expect(() => tenants.open(() => interceptor.intercept(httpContext({ [AGENT_ACTOR_KEY]: agentOf(TEST_TENANT_ID) }), handler))).toThrow(TenantContextError);
  });

  it('lets a guardless request through without asking for a tenant (no actor on it)', async () => {
    expect(await tenants.open(() => intercept({ headers: {}, tasukeCustomerProduct: { productKey: 'x' } }))).toBe('handled');
  });

  it('ignores what is not an HTTP request', async () => {
    const rpc = { getType: () => 'rpc' } as unknown as ExecutionContext;
    expect(await lastValueFrom(interceptor.intercept(rpc, handler))).toBe('handled');
  });

  it('knows every guard of the app by the prefix of its request key', () => {
    expect([AGENT_ACTOR_KEY, SERVICE_ACTOR_KEY, CONTACT_ACTOR_KEY].every((key) => key.startsWith(REQUEST_ACTOR_KEY_PREFIX))).toBe(true);
  });
});
