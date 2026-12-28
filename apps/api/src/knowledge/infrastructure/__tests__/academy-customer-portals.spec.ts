import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAcademyPortalRepository } from '../../../../test/fakes/in-memory-academy-portal.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { AcademyCustomerPortals } from '../academy-customer-portals.js';

const NOW = new Date('2026-12-28T12:00:00.000Z');
const GROUP = { groupId: '00000000-0000-7000-8000-0000000000ba' };
const DOMAIN = 'academia.example.com';

describe('the portals where customers enter (ADR-0176 §4)', () => {
  it('are those that are on, with whose customers they take, where they sign in and since when', async () => {
    const repository = new InMemoryAcademyPortalRepository();
    const portals = new AcademyCustomerPortals(repository);
    const change = async (changes: object) => {
      const portal = await repository.of(GROUP);
      const ctx = new DefaultDomainContextFactory(new FakeClock(NOW), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
      expectOk(portal.change(changes, ctx, { domains: [DOMAIN], identified: true }));
      expectOk(await repository.save(portal));
    };
    await change({ domain: DOMAIN, accountName: 'iBuilder', signInUrl: 'https://app.example.com/entrar' });
    expect((await portals.onAt(DOMAIN)).isNone()).toBe(true);
    await change({ on: true });
    expect((await portals.onAt(DOMAIN)).unwrap()).toEqual({ owner: GROUP, signInUrl: 'https://app.example.com/entrar', onSince: NOW });
    expect((await portals.onAt('otra.example.com')).isNone()).toBe(true);
    await change({ on: false });
    expect((await portals.onAt(DOMAIN)).isNone()).toBe(true);
  });
});
