import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { ProductGroup } from '../../../domain/product-group.js';
import type { ProductGroupRepository } from '../../../domain/product-group.repository.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

export interface ProductGroupRepositoryWorld {
  readonly repository: ProductGroupRepository;
  reset(): Promise<void>;
}

export const PRODUCT_A = '00000000-0000-7000-8000-0000000000aa';
export const PRODUCT_B = '00000000-0000-7000-8000-0000000000bb';
export const TOPIC_A = '00000000-0000-7000-8000-0000000000ca';
export const TOPIC_B = '00000000-0000-7000-8000-0000000000cb';

/** The suite both the in-memory and the Mongo repository must pass (tdd-workflow, contract tests). */
export function productGroupRepositoryContract(make: () => Promise<ProductGroupRepositoryWorld>): void {
  let world: ProductGroupRepositoryWorld;
  let clock: FakeClock;
  let ctx: DomainContext;
  beforeEach(async () => {
    world = await make();
    await world.reset();
    clock = new FakeClock();
    ctx = contextOfCurrentTenant(new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  });
  const aGroup = (name = 'iBuilder suite'): ProductGroup => expectOk(ProductGroup.create({ name }, ctx));
  const stored = async (group: ProductGroup): Promise<ProductGroup> => (await world.repository.findById(group.id)).unwrap();
  /** A group with both products as members and one alias of each, in the order B, A. */
  const aFullGroup = (): ProductGroup => {
    const group = aGroup();
    expectOk(group.addMember(PRODUCT_A, ctx));
    expectOk(group.addMember(PRODUCT_B, ctx));
    expectOk(group.addAlias({ productId: PRODUCT_B, topicId: TOPIC_B, label: 'Billing' }, ctx));
    expectOk(group.addAlias({ productId: PRODUCT_A, topicId: TOPIC_A, label: 'Access' }, ctx));
    return group;
  };

  describe('ProductGroupRepository contract', () => {
    it('persists and reloads every field with the version: members and aliases in their order, dates included', async () => {
      const group = aFullGroup();
      expectOk(await world.repository.save(group));
      const reloaded = await stored(group);
      expect(reloaded.toSnapshot()).toEqual({ ...group.toSnapshot(), version: 1 });
      expect(reloaded.members).toEqual([PRODUCT_A, PRODUCT_B]);
      expect(reloaded.aliases.map((alias) => alias.label)).toEqual(['Billing', 'Access']);
    });

    it('keeps a new alias order, a renamed alias and a removed member with its aliases', async () => {
      const group = aFullGroup();
      expectOk(await world.repository.save(group));
      const loaded = await stored(group);
      const [billing, access] = loaded.aliases.map((alias) => alias.id) as [string, string];
      expectOk(loaded.reorderAliases([access, billing], ctx));
      expectOk(loaded.renameAlias(access, 'Sign in', ctx));
      expectOk(await world.repository.save(loaded));
      expect((await stored(group)).aliases.map((alias) => [alias.id, alias.label])).toEqual([
        [access, 'Sign in'],
        [billing, 'Billing'],
      ]);

      const again = await stored(group);
      expectOk(again.removeMember(PRODUCT_B, ctx));
      expectOk(await world.repository.save(again));
      expect((await stored(group)).toSnapshot()).toMatchObject({ members: [PRODUCT_A], aliases: [{ id: access, productId: PRODUCT_A, topicId: TOPIC_A, label: 'Sign in' }], version: 3 });
    });

    it('persists the customer identity of the group in the shape of a product, replaces it, and keeps a group without one as null', async () => {
      const [configured, plain] = [aGroup('Configured'), aGroup('Plain')];
      expectOk(configured.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json', algorithms: ['ES256'], allowedOrigins: ['https://app.acme.example.com'] }, ctx));
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).customerIdentity).toEqual({
        issuer: 'https://auth.acme.example.com',
        jwksUri: 'https://auth.acme.example.com/jwks.json',
        publicKeys: [],
        algorithms: ['ES256'],
        allowedOrigins: ['https://app.acme.example.com'],
      });
      expect((await stored(plain)).customerIdentity).toBeNull();

      const key = { kid: 'ed-1', kty: 'OKP', crv: 'Ed25519', x: Buffer.alloc(32, 4).toString('base64url') };
      const reloaded = await stored(configured);
      expectOk(reloaded.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', publicKeys: [key] }, ctx));
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).customerIdentity).toMatchObject({ jwksUri: null, publicKeys: [key], allowedOrigins: [] });
    });

    it('persists the widget appearance of the group, replaces it, and keeps a group that never set it inheriting everything', async () => {
      const [configured, plain] = [aGroup('Configured'), aGroup('Plain')];
      const appearance = { colors: { light: { accent: '#0f766e', accentInk: '#ffffff' }, dark: { accent: '#5eead4' } }, radius: 0, font: 'host', variant: 'chat', tasu: false, seal: false, theme: 'auto', logo: { light: 'logo_light-1' } };
      expectOk(configured.configureWidgetAppearance(appearance, ctx));
      expectOk(await world.repository.save(configured));
      expectOk(await world.repository.save(plain));
      expect((await stored(configured)).toSnapshot().widgetAppearance).toEqual(appearance);
      expect((await stored(plain)).toSnapshot().widgetAppearance).toBeNull();
      expect((await stored(plain)).widgetAppearance).toEqual({});

      const reloaded = await stored(configured);
      expectOk(reloaded.configureWidgetAppearance({ radius: 8 }, ctx));
      expectOk(await world.repository.save(reloaded));
      expect((await stored(configured)).toSnapshot().widgetAppearance).toEqual({ radius: 8 });
    });

    it('lists every group of the organization oldest first, and nothing when there is none', async () => {
      expect(await world.repository.findAll()).toEqual([]);
      const groups = [aGroup('First'), aGroup('Second'), aGroup('Third')];
      for (const group of [groups[2], groups[0], groups[1]] as ProductGroup[]) expectOk(await world.repository.save(group));
      expect((await world.repository.findAll()).map((group) => group.name)).toEqual(['First', 'Second', 'Third']);
    });

    it('answers None for an unknown id', async () => {
      expect((await world.repository.findById('00000000-0000-7000-8000-0000000000ff')).isNone()).toBe(true);
    });

    it('returns Err(ConcurrencyError) on a stale write and on a second creation of the same id, keeping the stored state', async () => {
      const group = aGroup();
      expectOk(await world.repository.save(group));
      expectErr(await world.repository.save(group), ConcurrencyError); // the same instance, still at version 0
      const [a, b] = [await stored(group), await stored(group)];
      expectOk(a.addMember(PRODUCT_A, ctx));
      expectOk(b.addMember(PRODUCT_B, ctx));
      expectOk(await world.repository.save(a));
      expectErr(await world.repository.save(b), ConcurrencyError);
      expect((await stored(group)).members).toEqual([PRODUCT_A]);
    });

    it('stamps the time of the last change, keeping the time of creation', async () => {
      const group = aGroup();
      expectOk(await world.repository.save(group));
      const created = group.createdAt;
      clock.advance({ seconds: 60 });
      const loaded = await stored(group);
      expectOk(loaded.rename('Renamed', { ...ctx, now: clock.now() }));
      expectOk(await world.repository.save(loaded));
      const reloaded = await stored(group);
      expect([reloaded.name, reloaded.createdAt, reloaded.updatedAt]).toEqual(['Renamed', created, clock.now()]);
    });

    describe('deletion (ProductGroup.delete)', () => {
      it('removes a group marked deleted, leaving the other groups', async () => {
        const [kept, gone] = [aGroup('Kept'), aFullGroup()];
        expectOk(await world.repository.save(kept));
        expectOk(await world.repository.save(gone));
        const loaded = await stored(gone);
        loaded.delete(ctx);
        expectOk(await world.repository.save(loaded));
        expect((await world.repository.findById(gone.id)).isNone()).toBe(true);
        expect((await world.repository.findAll()).map((group) => group.id)).toEqual([kept.id]);
      });

      it('refuses to delete from a stale load, keeping the group as the newer write left it', async () => {
        const group = aGroup();
        expectOk(await world.repository.save(group));
        const [stale, fresh] = [await stored(group), await stored(group)];
        expectOk(fresh.addMember(PRODUCT_A, ctx));
        expectOk(await world.repository.save(fresh));
        stale.delete(ctx);
        expectErr(await world.repository.save(stale), ConcurrencyError);
        expect((await stored(group)).members).toEqual([PRODUCT_A]);
      });
    });
  });

  describe('ProductGroupRepository isolation between tenants (ADR-0030)', () => {
    it('never reads, lists, updates or deletes a group of another tenant', async () => {
      const group = aFullGroup();
      expectOk(await world.repository.save(group));
      const [toChange, toDelete] = [await stored(group), await stored(group)];
      await inTenant(OTHER_TENANT_ID, async () => {
        expect((await world.repository.findById(group.id)).isNone()).toBe(true);
        expect(await world.repository.findAll()).toEqual([]);
        expectOk(toChange.rename('Stolen', ctx));
        expectErr(await world.repository.save(toChange), ConcurrencyError);
        toDelete.delete(ctx);
        expectErr(await world.repository.save(toDelete), ConcurrencyError);
      });
      expect((await stored(group)).toSnapshot()).toMatchObject({ name: 'iBuilder suite', version: 1 });
    });
  });
}

export { describe };
