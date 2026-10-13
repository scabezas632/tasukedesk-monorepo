import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { Team } from '../../domain/team.js';
import { ProductsEscalationTeamDirectory } from '../escalation-team.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const ADA = '00000000-0000-7000-8000-00000000a001';

describe('ProductsEscalationTeamDirectory (implements the escalations port: a team, its product, level and members)', () => {
  it('answers a team of the tenant by any spelling of its id, and None for an unknown one or a value that is not an id', async () => {
    const teams = new InMemoryTeamRepository();
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const team = expectOk(Team.create({ productId: PRODUCT, name: 'Technology', level: 2 }, ctx));
    expectOk(team.addMember(ADA, ctx));
    expectOk(await teams.save(team));
    const directory = new ProductsEscalationTeamDirectory(teams);
    expect((await directory.find(team.id.toUpperCase())).unwrap()).toEqual({ id: team.id, productId: PRODUCT, level: 2, memberIds: [ADA] });
    expect(JSON.stringify((await directory.find(team.id)).unwrap())).not.toContain('Technology');
    expect((await directory.find('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    expect((await directory.find('tech')).isNone()).toBe(true);
    expect((await inTenant(OTHER_TENANT_ID, () => directory.find(team.id))).isNone()).toBe(true);
  });
});
