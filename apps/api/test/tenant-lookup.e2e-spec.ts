import { problemDetailsSchema } from '@tasuke/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TenantId } from '../src/shared/kernel/tenant-id.js';
import { Tenant } from '../src/tenancy/domain/tenant.js';
import type { ReservedTenantSlugs } from '../src/tenancy/domain/tenant.js';
import type { TenantRepository } from '../src/tenancy/domain/tenant.repository.js';
import { RESERVED_TENANT_SLUGS, TENANT_REPOSITORY } from '../src/tenancy/tenancy.tokens.js';
import { BudgetRateLimiter } from './fakes/fake-rate-limiter.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectOk } from './support/result.js';

const LOOKUPS = 3;

/** S9 in single mode: the lookup answers the organizations the operator created, never the hidden default one (its slug is reserved), with a limit of its own. */
describe('GET /v1/tenants/by-slug/{slug} in single mode (S9)', () => {
  let testApp: TestApp;
  let http: ReturnType<typeof request>;
  const lookups = new BudgetRateLimiter(LOOKUPS, 42);
  const signInOptions = new BudgetRateLimiter(1);

  beforeAll(async () => {
    testApp = await createTestApp({ tenantLookupRateLimiter: lookups, signInOptionsRateLimiter: signInOptions });
    http = request(testApp.app.getHttpServer());
    const created = expectOk(Tenant.create({ id: TenantId('00000000-0000-7000-a000-0000000000e1'), slug: 'initech', name: 'Initech' }, testApp.get<ReservedTenantSlugs>(RESERVED_TENANT_SLUGS)));
    expectOk(await testApp.get<TenantRepository>(TENANT_REPOSITORY).save(created));
  });
  afterAll(async () => {
    await testApp.close();
  });

  it('answers an organization the operator created, and 404 for the default one: its slug is reserved', async () => {
    lookups.reset();
    expect((await http.get('/v1/tenants/by-slug/initech').expect(200)).body).toEqual({ slug: 'initech', name: 'Initech' });
    expect(problemDetailsSchema.parse((await http.get('/v1/tenants/by-slug/default').expect(404)).body)).toMatchObject({ code: 'TENANT_NOT_FOUND' });
  });

  it('refuses a slug longer than a DNS label before looking it up', async () => {
    lookups.reset();
    expect(problemDetailsSchema.parse((await http.get(`/v1/tenants/by-slug/${'x'.repeat(64)}`).expect(422)).body)).toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('is counted per address by a limit of its own: a 429 with Retry-After, and the sign-in options keep their budget', async () => {
    lookups.reset();
    signInOptions.reset();
    for (let i = 0; i < LOOKUPS; i++) await http.get('/v1/tenants/by-slug/initech').expect(200);
    const refused = await http.get('/v1/tenants/by-slug/initech').expect(429);
    expect(refused.headers['retry-after']).toBe('42');
    expect(problemDetailsSchema.parse(refused.body)).toMatchObject({ code: 'RATE_LIMITED' });
    await http.get('/v1/auth/sign-in-options').expect(200);
  });
});
