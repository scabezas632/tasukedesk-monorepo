import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { RESERVED_CUSTOMER_ISSUERS } from '../customer-identity.js';
import { InvalidCustomerIdentityError, InvalidWidgetAppearanceError } from '../product.errors.js';
import {
  MAX_GROUP_ALIASES,
  MAX_GROUP_MEMBERS,
  PRODUCT_GROUP_ALIAS_ADDED,
  PRODUCT_GROUP_ALIAS_REMOVED,
  PRODUCT_GROUP_ALIAS_RENAMED,
  PRODUCT_GROUP_ALIASES_REORDERED,
  PRODUCT_GROUP_CREATED,
  PRODUCT_GROUP_CUSTOMER_IDENTITY_CONFIGURED,
  PRODUCT_GROUP_DELETED,
  PRODUCT_GROUP_MEMBER_ADDED,
  PRODUCT_GROUP_MEMBER_REMOVED,
  PRODUCT_GROUP_RENAMED,
  PRODUCT_GROUP_WIDGET_APPEARANCE_CONFIGURED,
  ProductGroup,
} from '../product-group.js';
import {
  AliasLabelTakenError,
  AliasLimitReachedError,
  AliasNotFoundError,
  AliasProductNotInGroupError,
  InvalidProductGroupDataError,
  ProductGroupMemberAlreadyExistsError,
  ProductGroupMemberLimitReachedError,
  ProductGroupMemberNotFoundError,
} from '../product-group.errors.js';

const HELP_DESK = '00000000-0000-7000-8000-0000000000a1';
const ONBOARDING = '00000000-0000-7000-8000-0000000000a2';
const BILLING = '00000000-0000-7000-8000-0000000000a3';
const ANOMALY = '00000000-0000-7000-8000-0000000000b1';
const SETUP = '00000000-0000-7000-8000-0000000000b2';
const NEW_SITE = '00000000-0000-7000-8000-0000000000b3';
const UNKNOWN = '00000000-0000-7000-8000-0000000000ff';

const productId = (n: number): string => `00000000-0000-7000-8000-1${n.toString(16).padStart(11, '0')}`;
const topicId = (n: number): string => `00000000-0000-7000-8000-2${n.toString(16).padStart(11, '0')}`;

describe('ProductGroup (ADR-0116)', () => {
  let clock: FakeClock;
  let ctx: DomainContext;
  beforeEach(() => {
    clock = new FakeClock();
    ctx = new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({
      actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] },
    });
  });
  const later = (): DomainContext => {
    clock.advance({ minutes: 5 });
    return { ...ctx, now: clock.now() };
  };
  const aGroup = (...members: string[]): ProductGroup => {
    const group = expectOk(ProductGroup.create({ name: 'iBuilder' }, ctx));
    for (const member of members) expectOk(group.addMember(member, ctx));
    group.acknowledgeEvents(group.peekEvents()); // the tests below look at what happens AFTER the arrangement
    return group;
  };
  const eventsOf = (group: ProductGroup): [string, Record<string, unknown>, string | null][] => group.peekEvents().map((e) => [e.type, e.payload, e.productId]);

  describe('create', () => {
    it('starts with its trimmed name and nothing else configured', () => {
      const group = expectOk(ProductGroup.create({ name: '  Portal iBuilder ' }, ctx));
      expect(group.toSnapshot()).toEqual({
        id: group.id,
        version: 0,
        name: 'Portal iBuilder',
        members: [],
        customerIdentity: null,
        widgetAppearance: null,
        aliases: [],
        createdAt: ctx.now,
        updatedAt: ctx.now,
      });
    });

    it('records one organization-level event with its id only, never the name', () => {
      const group = expectOk(ProductGroup.create({ name: 'iBuilder' }, ctx));
      expect(eventsOf(group)).toEqual([[PRODUCT_GROUP_CREATED, { groupId: group.id }, null]]);
      expect(group.peekEvents()[0]?.aggregateType).toBe('ProductGroup');
    });

    it.each([
      ['a blank name', '   '],
      ['a name over 100 characters', 'x'.repeat(101)],
    ])('rejects %s', (_, name) => {
      expect(expectErr(ProductGroup.create({ name }, ctx), InvalidProductGroupDataError).field).toBe('name');
    });

    it('measures the name in characters, so 100 accented characters fit', () => {
      expect(expectOk(ProductGroup.create({ name: 'é'.repeat(100) }, ctx)).name).toHaveLength(100);
    });
  });

  describe('rename', () => {
    it('changes the name, moves updatedAt and records the id only', () => {
      const group = aGroup();
      const next = later();
      expectOk(group.rename(' Clientes ', next));
      expect(group.name).toBe('Clientes');
      expect(group.updatedAt).toEqual(next.now);
      expect(eventsOf(group)).toEqual([[PRODUCT_GROUP_RENAMED, { groupId: group.id }, null]]);
    });

    it('is idempotent', () => {
      const group = aGroup();
      expectOk(group.rename('iBuilder', ctx));
      expect(group.peekEvents()).toEqual([]);
    });

    it('rejects a blank name and keeps the old one', () => {
      const group = aGroup();
      expect(expectErr(group.rename(' ', ctx), InvalidProductGroupDataError).field).toBe('name');
      expect(group.name).toBe('iBuilder');
    });
  });

  describe('members', () => {
    it('adds products in order and records each one', () => {
      const group = aGroup();
      expectOk(group.addMember(HELP_DESK, ctx));
      expectOk(group.addMember(ONBOARDING, ctx));
      expect(group.members).toEqual([HELP_DESK, ONBOARDING]);
      expect(group.hasMember(ONBOARDING)).toBe(true);
      expect(eventsOf(group)).toEqual([
        [PRODUCT_GROUP_MEMBER_ADDED, { groupId: group.id, productId: HELP_DESK }, null],
        [PRODUCT_GROUP_MEMBER_ADDED, { groupId: group.id, productId: ONBOARDING }, null],
      ]);
    });

    it('rejects a product id that is not a canonical UUID', () => {
      expect(expectErr(aGroup().addMember('help-desk', ctx), InvalidProductGroupDataError).field).toBe('productId');
    });

    it('rejects a product that is already a member', () => {
      expectErr(aGroup(HELP_DESK).addMember(HELP_DESK, ctx), ProductGroupMemberAlreadyExistsError);
    });

    it(`holds at most ${MAX_GROUP_MEMBERS} products`, () => {
      const group = aGroup(...Array.from({ length: MAX_GROUP_MEMBERS }, (_, i) => productId(i)));
      expectErr(group.addMember(productId(MAX_GROUP_MEMBERS), ctx), ProductGroupMemberLimitReachedError);
    });

    it('rejects removing a product that is not a member', () => {
      expectErr(aGroup(HELP_DESK).removeMember(ONBOARDING, ctx), ProductGroupMemberNotFoundError);
    });

    it('removing a product removes every alias pointing to it and says which ones (ADR-0116 §10)', () => {
      const group = aGroup(HELP_DESK, ONBOARDING);
      const anomaly = expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía en el sistema' }, ctx));
      const newSite = expectOk(group.addAlias({ productId: ONBOARDING, topicId: NEW_SITE, label: 'Nueva Obra' }, ctx));
      const setup = expectOk(group.addAlias({ productId: HELP_DESK, topicId: SETUP, label: 'Apoyo en la configuración' }, ctx));
      group.acknowledgeEvents(group.peekEvents());

      const removed = expectOk(group.removeMember(HELP_DESK, ctx));

      expect(removed).toEqual({ removedAliasIds: [anomaly, setup] });
      expect(group.members).toEqual([ONBOARDING]);
      expect(group.aliases.map((a) => a.id)).toEqual([newSite]);
      expect(eventsOf(group)).toEqual([[PRODUCT_GROUP_MEMBER_REMOVED, { groupId: group.id, productId: HELP_DESK, removedAliasIds: [anomaly, setup] }, null]]);
    });
  });

  describe('customer identity (ADR-0116 §1, shape of ADR-0023)', () => {
    const identity = { issuer: ' https://auth.ibuilder.example.com ', jwksUri: 'https://auth.ibuilder.example.com/jwks.json', allowedOrigins: ['HTTPS://App.iBuilder.example.com'] };

    it('is null until configured', () => {
      expect(aGroup().customerIdentity).toBeNull();
    });

    it('is kept in the normalized form of parseCustomerIdentity and records the id only', () => {
      const group = aGroup();
      expectOk(group.configureCustomerIdentity(identity, ctx));
      expect(group.customerIdentity).toEqual({
        issuer: 'https://auth.ibuilder.example.com',
        jwksUri: 'https://auth.ibuilder.example.com/jwks.json',
        publicKeys: [],
        algorithms: ['RS256', 'ES256', 'EdDSA'],
        allowedOrigins: ['https://app.ibuilder.example.com'],
      });
      expect(eventsOf(group)).toEqual([[PRODUCT_GROUP_CUSTOMER_IDENTITY_CONFIGURED, { groupId: group.id }, null]]);
    });

    it('is idempotent', () => {
      const group = aGroup();
      expectOk(group.configureCustomerIdentity(identity, ctx));
      group.acknowledgeEvents(group.peekEvents());
      expectOk(group.configureCustomerIdentity(identity, ctx));
      expect(group.peekEvents()).toEqual([]);
    });

    it('is idempotent on a group read back from storage, whatever the order of its keys or the extra keys stored with it', () => {
      const stored = {
        allowedOrigins: ['https://app.ibuilder.example.com'],
        algorithms: ['RS256', 'ES256', 'EdDSA'],
        publicKeys: [],
        jwksUri: 'https://auth.ibuilder.example.com/jwks.json',
        issuer: 'https://auth.ibuilder.example.com',
        _id: 'kept by the database', // a key the domain does not model
      };
      const group = ProductGroup.fromSnapshot({ id: UNKNOWN, version: 2, name: 'iBuilder', members: [], aliases: [], customerIdentity: stored, createdAt: ctx.now, updatedAt: ctx.now });
      expectOk(group.configureCustomerIdentity(identity, later()));
      expect(group.peekEvents()).toEqual([]);
      expect(group.updatedAt).toEqual(ctx.now);
    });

    it('is idempotent for public keys read back with their members in another order', () => {
      const key = { kid: 'k1', kty: 'OKP' as const, crv: 'Ed25519', x: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo' };
      const group = aGroup();
      expectOk(group.configureCustomerIdentity({ issuer: 'https://auth.ibuilder.example.com', publicKeys: [key], algorithms: ['EdDSA'] }, ctx));
      const snapshot = group.toSnapshot();
      const kept = snapshot.customerIdentity;
      if (kept === null) throw new Error('the identity was not configured');
      const reordered = { ...snapshot, customerIdentity: { ...kept, publicKeys: kept.publicKeys.map((k) => Object.fromEntries(Object.entries(k).reverse()) as typeof k) } };
      const restored = ProductGroup.fromSnapshot(reordered);
      expectOk(restored.configureCustomerIdentity({ issuer: 'https://auth.ibuilder.example.com', publicKeys: [key], algorithms: ['EdDSA'] }, later()));
      expect(restored.peekEvents()).toEqual([]);
      expect(restored.updatedAt).toEqual(ctx.now);
    });

    it('tells a stored public key apart from the configured one by a change in any of its members', () => {
      const key = { kid: 'k1', kty: 'OKP' as const, crv: 'Ed25519', x: '11qYAYKxCrfVS_7TyWQHOg7hcvPapiMlrwIaaPcHURo' };
      const configured = aGroup();
      expectOk(configured.configureCustomerIdentity({ issuer: 'https://auth.ibuilder.example.com', publicKeys: [key], algorithms: ['EdDSA'] }, ctx));
      const snapshot = configured.toSnapshot();
      const kept = snapshot.customerIdentity;
      if (kept === null) throw new Error('the identity was not configured');
      const changes = { kid: 'k2', kty: 'EC', crv: 'P-256', x: 'another', y: 'set', n: 'set', e: 'set' } satisfies Record<keyof (typeof kept.publicKeys)[number], string>;
      for (const [member, value] of Object.entries(changes)) {
        const stored = ProductGroup.fromSnapshot({ ...snapshot, customerIdentity: { ...kept, publicKeys: [{ ...key, [member]: value }] } });
        expectOk(stored.configureCustomerIdentity({ issuer: 'https://auth.ibuilder.example.com', publicKeys: [key], algorithms: ['EdDSA'] }, later()));
        expect(stored.peekEvents().map((event) => event.type), member).toEqual([PRODUCT_GROUP_CUSTOMER_IDENTITY_CONFIGURED]);
      }
    });

    it("rejects the issuer of Tasuke's own tokens and keeps what it had", () => {
      const group = aGroup();
      for (const issuer of RESERVED_CUSTOMER_ISSUERS) expect(expectErr(group.configureCustomerIdentity({ ...identity, issuer }, ctx), InvalidCustomerIdentityError).field).toBe('issuer');
      expect(group.customerIdentity).toBeNull();
    });

    it('hands out a copy', () => {
      const group = aGroup();
      expectOk(group.configureCustomerIdentity(identity, ctx));
      (group.customerIdentity?.allowedOrigins as string[]).push('https://evil.example.com');
      expect(group.customerIdentity?.allowedOrigins).toEqual(['https://app.ibuilder.example.com']);
    });
  });

  describe('widget appearance (ADR-0116 §5, overrides of ADR-0107 §22)', () => {
    it('has no options of its own until configured, so everything inherits', () => {
      expect(aGroup().widgetAppearance).toEqual({});
    });

    it('keeps the options the kernel parser normalized and records the id only', () => {
      const group = aGroup();
      expectOk(group.configureWidgetAppearance({ colors: { light: { accent: '#0F766E' } }, radius: 4 }, ctx));
      expect(group.widgetAppearance).toEqual({ colors: { light: { accent: '#0f766e' } }, radius: 4 });
      expect(eventsOf(group)).toEqual([[PRODUCT_GROUP_WIDGET_APPEARANCE_CONFIGURED, { groupId: group.id }, null]]);
    });

    it('saving no options on a group that never had any changes nothing', () => {
      const group = aGroup();
      expectOk(group.configureWidgetAppearance({}, ctx));
      expect(group.peekEvents()).toEqual([]);
    });

    it('rejects an invalid option', () => {
      expectErr(aGroup().configureWidgetAppearance({ radius: 999 }, ctx), InvalidWidgetAppearanceError);
    });
  });

  describe('aliases (ADR-0116 §6)', () => {
    it('adds an alias to a member product with its trimmed label, in order, and records ids only', () => {
      const group = aGroup(HELP_DESK, ONBOARDING);
      const first = expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: '  Anomalía en el sistema ' }, ctx));
      const second = expectOk(group.addAlias({ productId: ONBOARDING, topicId: NEW_SITE, label: 'Nueva Obra' }, ctx));
      expect(group.aliases).toEqual([
        { id: first, productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía en el sistema' },
        { id: second, productId: ONBOARDING, topicId: NEW_SITE, label: 'Nueva Obra' },
      ]);
      expect(eventsOf(group)[0]).toEqual([PRODUCT_GROUP_ALIAS_ADDED, { groupId: group.id, aliasId: first, productId: HELP_DESK, topicId: ANOMALY }, null]);
    });

    it('lets several aliases point to topics of the same product', () => {
      const group = aGroup(HELP_DESK);
      expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía' }, ctx));
      expectOk(group.addAlias({ productId: HELP_DESK, topicId: SETUP, label: 'Configuración' }, ctx));
      expect(group.aliases).toHaveLength(2);
    });

    it('rejects an alias to a product that is not a member', () => {
      expectErr(aGroup(HELP_DESK).addAlias({ productId: BILLING, topicId: ANOMALY, label: 'Cotización' }, ctx), AliasProductNotInGroupError);
    });

    it.each([
      ['a topic id that is not a canonical UUID', { topicId: 'anomaly' }, 'topicId'],
      ['a blank label', { label: '  ' }, 'label'],
      ['a label over 100 characters', { label: 'x'.repeat(101) }, 'label'],
    ])('rejects %s', (_, override, field) => {
      const group = aGroup(HELP_DESK);
      expect(expectErr(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía', ...override }, ctx), InvalidProductGroupDataError).field).toBe(field);
      expect(group.aliases).toEqual([]);
    });

    it('rejects a label another alias of the group has, whatever the letter case, blanks or Unicode form', () => {
      const group = aGroup(HELP_DESK, ONBOARDING);
      expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía' }, ctx));
      expectErr(group.addAlias({ productId: ONBOARDING, topicId: NEW_SITE, label: ' ANOMALÍA ' }, ctx), AliasLabelTakenError);
    });

    it('rejects a label in decomposed Unicode (NFD) that another alias has in composed form (NFC)', () => {
      const group = aGroup(HELP_DESK, ONBOARDING);
      expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía'.normalize('NFC') }, ctx));
      const decomposed = 'Anomalía'.normalize('NFD');
      expect(decomposed).not.toBe('Anomalía'.normalize('NFC'));
      expectErr(group.addAlias({ productId: ONBOARDING, topicId: NEW_SITE, label: decomposed }, ctx), AliasLabelTakenError);
    });

    it(`holds at most ${MAX_GROUP_ALIASES} aliases`, () => {
      const group = aGroup(HELP_DESK);
      for (let i = 0; i < MAX_GROUP_ALIASES; i += 1) expectOk(group.addAlias({ productId: HELP_DESK, topicId: topicId(i), label: `Alias ${i}` }, ctx));
      expectErr(group.addAlias({ productId: HELP_DESK, topicId: topicId(MAX_GROUP_ALIASES), label: 'One more' }, ctx), AliasLimitReachedError);
    });

    describe('rename', () => {
      it('changes the label and records ids only', () => {
        const group = aGroup(HELP_DESK);
        const alias = expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía' }, ctx));
        group.acknowledgeEvents(group.peekEvents());
        expectOk(group.renameAlias(alias, ' Algo no funciona ', ctx));
        expect(group.aliases[0]?.label).toBe('Algo no funciona');
        expect(eventsOf(group)).toEqual([[PRODUCT_GROUP_ALIAS_RENAMED, { groupId: group.id, aliasId: alias }, null]]);
      });

      it('may change only the letter case of its own label', () => {
        const group = aGroup(HELP_DESK);
        const alias = expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'anomalía' }, ctx));
        expectOk(group.renameAlias(alias, 'Anomalía', ctx));
        expect(group.aliases[0]?.label).toBe('Anomalía');
      });

      it('is idempotent', () => {
        const group = aGroup(HELP_DESK);
        const alias = expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía' }, ctx));
        group.acknowledgeEvents(group.peekEvents());
        expectOk(group.renameAlias(alias, 'Anomalía', ctx));
        expect(group.peekEvents()).toEqual([]);
      });

      it("rejects another alias's label, an invalid label and an unknown alias", () => {
        const group = aGroup(HELP_DESK);
        const alias = expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía' }, ctx));
        expectOk(group.addAlias({ productId: HELP_DESK, topicId: SETUP, label: 'Configuración' }, ctx));
        expectErr(group.renameAlias(alias, 'configuración', ctx), AliasLabelTakenError);
        expect(expectErr(group.renameAlias(alias, '', ctx), InvalidProductGroupDataError).field).toBe('label');
        expectErr(group.renameAlias(UNKNOWN, 'Otra', ctx), AliasNotFoundError);
        expect(group.aliases[0]?.label).toBe('Anomalía');
      });
    });

    describe('reorder', () => {
      const threeAliases = (): { group: ProductGroup; ids: string[] } => {
        const group = aGroup(HELP_DESK, ONBOARDING);
        const ids = [
          expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'A' }, ctx)),
          expectOk(group.addAlias({ productId: HELP_DESK, topicId: SETUP, label: 'B' }, ctx)),
          expectOk(group.addAlias({ productId: ONBOARDING, topicId: NEW_SITE, label: 'C' }, ctx)),
        ];
        group.acknowledgeEvents(group.peekEvents());
        return { group, ids };
      };

      it('puts the aliases in the given order and records it', () => {
        const { group, ids } = threeAliases();
        const order = [ids[2], ids[0], ids[1]] as string[];
        expectOk(group.reorderAliases(order, ctx));
        expect(group.aliases.map((a) => a.id)).toEqual(order);
        expect(eventsOf(group)).toEqual([[PRODUCT_GROUP_ALIASES_REORDERED, { groupId: group.id, aliasIds: order }, null]]);
      });

      it('is idempotent', () => {
        const { group, ids } = threeAliases();
        expectOk(group.reorderAliases(ids, ctx));
        expect(group.peekEvents()).toEqual([]);
      });

      it.each([
        ['a missing alias', (ids: string[]) => [ids[0], ids[1]]],
        ['a repeated alias', (ids: string[]) => [ids[0], ids[0], ids[1]]],
        ['an unknown alias', (ids: string[]) => [ids[0], ids[1], UNKNOWN]],
        ['an extra alias', (ids: string[]) => [...ids, UNKNOWN]],
      ])('rejects an order with %s, which is not a permutation', (_, orderOf) => {
        const { group, ids } = threeAliases();
        expect(expectErr(group.reorderAliases(orderOf(ids) as string[], ctx), InvalidProductGroupDataError).field).toBe('aliasIds');
        expect(group.aliases.map((a) => a.id)).toEqual(ids);
      });
    });

    describe('remove', () => {
      it('removes the alias and records it', () => {
        const group = aGroup(HELP_DESK);
        const alias = expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía' }, ctx));
        group.acknowledgeEvents(group.peekEvents());
        expectOk(group.removeAlias(alias, ctx));
        expect(group.aliases).toEqual([]);
        expect(eventsOf(group)).toEqual([[PRODUCT_GROUP_ALIAS_REMOVED, { groupId: group.id, aliasId: alias }, null]]);
      });

      it('rejects an unknown alias', () => {
        expectErr(aGroup(HELP_DESK).removeAlias(UNKNOWN, ctx), AliasNotFoundError);
      });

      it('removes every alias pointing to a deleted topic and says which ones (ADR-0116 §10)', () => {
        const group = aGroup(HELP_DESK, ONBOARDING);
        const first = expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía' }, ctx));
        const kept = expectOk(group.addAlias({ productId: ONBOARDING, topicId: NEW_SITE, label: 'Nueva Obra' }, ctx));
        const second = expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Error' }, ctx));
        group.acknowledgeEvents(group.peekEvents());
        expect(group.removeAliasesOfTopic(ANOMALY, ctx)).toEqual([first, second]);
        expect(group.aliases.map((a) => a.id)).toEqual([kept]);
        expect(eventsOf(group).map(([type, payload]) => [type, payload])).toEqual([
          [PRODUCT_GROUP_ALIAS_REMOVED, { groupId: group.id, aliasId: first }],
          [PRODUCT_GROUP_ALIAS_REMOVED, { groupId: group.id, aliasId: second }],
        ]);
        expect(group.removeAliasesOfTopic(SETUP, ctx)).toEqual([]);
      });
    });

    it('offers, in order, only the aliases whose product is active and whose topic is not archived (ADR-0116 §10)', () => {
      const group = aGroup(HELP_DESK, ONBOARDING);
      const anomaly = expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía' }, ctx));
      expectOk(group.addAlias({ productId: HELP_DESK, topicId: SETUP, label: 'Configuración' }, ctx));
      expectOk(group.addAlias({ productId: ONBOARDING, topicId: NEW_SITE, label: 'Nueva Obra' }, ctx));
      const offered = group.offeredAliases({ activeProductIds: new Set([HELP_DESK]), activeTopicIds: new Set([ANOMALY, NEW_SITE]) });
      expect(offered.map((a) => a.id)).toEqual([anomaly]);
    });
  });

  describe('delete', () => {
    it('is marked deleted once and records the id only', () => {
      const group = aGroup();
      group.delete(ctx);
      group.delete(ctx);
      expect(group.isDeleted).toBe(true);
      expect(eventsOf(group)).toEqual([[PRODUCT_GROUP_DELETED, { groupId: group.id }, null]]);
    });
  });

  describe('snapshot', () => {
    it('round-trips through fromSnapshot without sharing state', () => {
      const group = aGroup(HELP_DESK);
      expectOk(group.addAlias({ productId: HELP_DESK, topicId: ANOMALY, label: 'Anomalía' }, ctx));
      expectOk(group.configureCustomerIdentity({ issuer: 'https://auth.ibuilder.example.com', jwksUri: 'https://auth.ibuilder.example.com/jwks.json' }, ctx));
      expectOk(group.configureWidgetAppearance({ colors: { dark: { ink: '#e8eaf4' } } }, ctx));
      const snapshot = group.toSnapshot();
      const restored = ProductGroup.fromSnapshot(snapshot);
      expect(restored.toSnapshot()).toEqual(snapshot);
      snapshot.members.push(ONBOARDING);
      snapshot.aliases[0]!.label = 'changed';
      expect(restored.members).toEqual([HELP_DESK]);
      expect(restored.aliases[0]?.label).toBe('Anomalía');
    });

    it('reads missing optional fields of a stored group as null', () => {
      const restored = ProductGroup.fromSnapshot({ id: UNKNOWN, version: 3, name: 'Old', members: [HELP_DESK], aliases: [], createdAt: ctx.now, updatedAt: ctx.now });
      expect(restored.customerIdentity).toBeNull();
      expect(restored.toSnapshot().widgetAppearance).toBeNull();
      expect(restored.version).toBe(3);
    });
  });
});
