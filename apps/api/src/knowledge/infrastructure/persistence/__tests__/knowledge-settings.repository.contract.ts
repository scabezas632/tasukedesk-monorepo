import { beforeEach, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import type { DomainEvent } from '../../../../shared/kernel/domain-event.js';
import { KNOWLEDGE_SETTINGS_CHANGED } from '../../../domain/knowledge-settings.js';
import type { KnowledgeSettingsRepository } from '../../../domain/knowledge-settings.repository.js';

export interface KnowledgeSettingsWorld {
  readonly settings: KnowledgeSettingsRepository;
  reset(): Promise<void>;
  events(): Promise<readonly Pick<DomainEvent, 'type' | 'payload'>[]>;
}

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const ANA = '00000000-0000-7000-8000-0000000000e1';

/** The suite the in-memory and the Mongo settings of the academy must pass (ADR-0170 §4). */
export function knowledgeSettingsContract(make: () => Promise<KnowledgeSettingsWorld>): void {
  let world: KnowledgeSettingsWorld;
  const ids = new FakeIdGenerator();
  const ctx = () =>
    contextOfCurrentTenant(new DefaultDomainContextFactory(new FakeClock(new Date('2026-12-24T12:00:00.000Z')), ids).create({ actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ANA, tenantAdmin: false, memberships: [], teamIds: [] } }));
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  it('keeps what a product decided, with its event, and nothing for the others', async () => {
    const settings = await world.settings.of(PRODUCT.toUpperCase());
    expectOk(settings.change({ suggestsArticles: true, academyName: 'Academia iBuilder', academyUrl: 'https://app.example.com/academia', sharesCertificates: true }, ctx()));
    expectOk(await world.settings.save(settings));
    expect((await world.settings.of(PRODUCT)).toSnapshot()).toEqual({ productId: PRODUCT, version: 1, suggestsArticles: true, academyName: 'Academia iBuilder', academyUrl: 'https://app.example.com/academia', sharesCertificates: true, updatedAt: new Date('2026-12-24T12:00:00.000Z'), updatedBy: ANA });
    expect((await world.settings.of(OTHER_PRODUCT)).values).toEqual({ suggestsArticles: false, academyName: null, academyUrl: null, sharesCertificates: false });
    expect((await world.settings.of('nada')).values.suggestsArticles).toBe(false);
    expect(await inTenant(OTHER_TENANT_ID, async () => (await world.settings.of(PRODUCT)).values.suggestsArticles)).toBe(false);
    expect(await world.events()).toEqual([{ type: KNOWLEDGE_SETTINGS_CHANGED, payload: { productId: PRODUCT, keys: ['suggestsArticles', 'academyName', 'academyUrl', 'sharesCertificates'], suggestsArticles: true, sharesCertificates: true } }]);
  });

  it('tells the names of the academies that have one', async () => {
    for (const [productId, academyName] of [[PRODUCT, 'Academia iBuilder'], [OTHER_PRODUCT, null]] as const) {
      const settings = await world.settings.of(productId);
      expectOk(settings.change({ suggestsArticles: true, academyName }, ctx()));
      expectOk(await world.settings.save(settings));
    }
    expect(await world.settings.academyNames([PRODUCT, OTHER_PRODUCT, ANA])).toEqual(new Map([[PRODUCT, 'Academia iBuilder']]));
    expect([await world.settings.academyNames([OTHER_PRODUCT]), await world.settings.academyNames([])]).toEqual([new Map(), new Map()]);
    expect(await inTenant(OTHER_TENANT_ID, () => world.settings.academyNames([PRODUCT]))).toEqual(new Map());
  });

  it('forgets the name and the page of an academy that has none any more', async () => {
    for (const changes of [{ academyName: 'Academia iBuilder', academyUrl: 'https://app.example.com/academia' }, { academyName: null, academyUrl: null }]) {
      const settings = await world.settings.of(PRODUCT);
      expectOk(settings.change(changes, ctx()));
      expectOk(await world.settings.save(settings));
    }
    expect((await world.settings.of(PRODUCT)).values).toEqual({ suggestsArticles: false, academyName: null, academyUrl: null, sharesCertificates: false });
  });

  it('refuses a stale write, also when both were the first', async () => {
    const [first, second] = [await world.settings.of(PRODUCT), await world.settings.of(PRODUCT)];
    for (const settings of [first, second]) expectOk(settings.change({ suggestsArticles: true }, ctx()));
    expectOk(await world.settings.save(first));
    expectErr(await world.settings.save(second), ConcurrencyError);
    const [third, fourth] = [await world.settings.of(PRODUCT), await world.settings.of(PRODUCT)];
    for (const settings of [third, fourth]) expectOk(settings.change({ suggestsArticles: false }, ctx()));
    expectOk(await world.settings.save(third));
    expectErr(await world.settings.save(fourth), ConcurrencyError);
    expect(await world.events()).toHaveLength(2);
  });
}
