import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryTeamRepository } from '../../../../test/in-memory/in-memory-team.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Team } from '../../../products/domain/team.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ProductsHelpDeskDirectory } from '../products-help-desk.directory.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER = '00000000-0000-7000-8000-0000000000bb';

/** ADR-0025, ADR-0057: the help desk of a product is its level-1 team; the contacts context asks for it through its own port. */
describe('ProductsHelpDeskDirectory', () => {
  it('names the level-1 team of the product, in any letter case; None for a product without one or a value that is not an id', async () => {
    const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    const teams = new InMemoryTeamRepository();
    const helpDesk = expectOk(Team.create({ productId: PRODUCT, name: 'Mesa de ayuda', level: 1 }, ctx));
    expectOk(await teams.save(helpDesk));
    expectOk(await teams.save(expectOk(Team.create({ productId: PRODUCT, name: 'Facturación', level: 2 }, ctx))));
    expectOk(await teams.save(expectOk(Team.create({ productId: OTHER, name: 'Facturación', level: 2 }, ctx))));
    const directory = new ProductsHelpDeskDirectory(teams);
    expect((await directory.helpDeskTeamOf(PRODUCT.toUpperCase())).unwrap()).toBe(helpDesk.id);
    expect((await directory.helpDeskTeamOf(OTHER)).isNone()).toBe(true);
    expect((await directory.helpDeskTeamOf('product')).isNone()).toBe(true);
  });
});
