import { Controller, Get, Inject, Injectable, Post, UseGuards } from '@nestjs/common';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { problemDetailsSchema } from '@tasuke/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AGENT_ACTOR_KEY } from '../src/identity/infrastructure/http/agent-auth.guard.js';
import type { RequestTenant } from '../src/shared/infrastructure/tenancy/request-tenant.js';
import { REQUEST_TENANT } from '../src/shared/infrastructure/tenancy/tenancy.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { OTHER_TENANT_ID } from './support/tenant.js';

let handled = 0;

/** A guard that authenticates like the real ones (it stamps the request's tenant), except that `x-forge: other` puts an actor of another tenant on the request. */
@Injectable()
class ForgingGuard implements CanActivate {
  constructor(@Inject(REQUEST_TENANT) private readonly tenant: RequestTenant) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Record<string, unknown> & { headers: Record<string, string | undefined> }>();
    const stamped = this.tenant.stamp().unwrap();
    const tenantId = req.headers['x-forge'] === 'other' ? OTHER_TENANT_ID : stamped;
    const actor: ActorRef = { type: 'AGENT', tenantId, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: true, memberships: [], teamIds: [] };
    req[AGENT_ACTOR_KEY] = actor;
    return true;
  }
}

@Controller({ path: 'tenant-probe', version: '1' })
class TenantProbeController {
  @Get('read')
  @UseGuards(ForgingGuard)
  read(): { read: true } {
    handled += 1;
    return { read: true };
  }

  @Post('write')
  @UseGuards(ForgingGuard)
  write(): { written: true } {
    handled += 1;
    return { written: true };
  }

  @Get('open')
  open(): { open: true } {
    handled += 1;
    return { open: true };
  }
}

/**
 * ADR-0030, tenant before product, at the HTTP edge: a read use case builds no DomainContext, so only a check after the guards stops an actor of another tenant
 * from reading inside this one. The app refuses it with the generic 500 of a bug, naming no tenant, before the handler runs; reads and writes alike.
 */
describe('an actor of another tenant on a request (ADR-0030)', () => {
  let testApp: TestApp;

  beforeAll(async () => {
    testApp = await createTestApp({ controllers: [TenantProbeController] });
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(() => {
    handled = 0;
  });

  const http = () => request(testApp.app.getHttpServer());

  it.each([
    ['a read', () => http().get('/v1/tenant-probe/read')],
    ['a write', () => http().post('/v1/tenant-probe/write')],
  ])('refuses %s by a forged actor with a generic 500, before the handler runs', async (_, send) => {
    const res = await send().set('x-forge', 'other').expect(500);
    expect(res.headers['content-type']).toMatch(/^application\/problem\+json/);
    expect(problemDetailsSchema.parse(res.body)).toEqual(res.body);
    expect(JSON.stringify(res.body)).not.toContain(OTHER_TENANT_ID);
    expect(handled).toBe(0);
  });

  it('answers the same read by an actor of the request’s own tenant', async () => {
    expect((await http().get('/v1/tenant-probe/read').expect(200)).body).toEqual({ read: true });
    expect(handled).toBe(1);
  });

  it('lets a guardless route through: it carries no actor', async () => {
    expect((await http().get('/v1/tenant-probe/open').expect(200)).body).toEqual({ open: true });
  });
});
