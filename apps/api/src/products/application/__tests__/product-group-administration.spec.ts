import { beforeEach, describe, expect, it } from 'vitest';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { InMemoryWidgetLogoStore } from '../../../../test/in-memory/in-memory-widget-logo-store.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { ADMIN_ID, GHOST_ID, ProductGroupWorld, SERVICE, SYSTEM, TENANT_ADMIN, productAdminOf } from '../../../../test/support/product-group-world.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { CustomerIssuerTakenError, InvalidCustomerIdentityError, ProductAdministrationNotAllowedError } from '../../domain/product.errors.js';
import { InvalidProductGroupDataError, ProductGroupNotFoundError } from '../../domain/product-group.errors.js';
import { ConfigureCustomerIdentity } from '../configure-customer-identity.js';
import { ProductConfigurationPolicy } from '../product-configuration.policy.js';
import {
  ConfigureProductGroupCustomerIdentity,
  CreateProductGroup,
  DeleteProductGroup,
  GetProductGroup,
  ListProductGroups,
  RenameProductGroup,
} from '../product-group-administration.js';

const identity = { issuer: 'https://auth.portal.example.com', jwksUri: 'https://auth.portal.example.com/jwks.json' };

describe('product group administration (ADR-0116 §1, §4, §10): only the TENANT_ADMIN creates, renames, deletes, reads and configures groups', () => {
  let world: ProductGroupWorld;
  let create: CreateProductGroup;
  let rename: RenameProductGroup;
  let remove: DeleteProductGroup;
  let list: ListProductGroups;
  let get: GetProductGroup;
  let configure: ConfigureProductGroupCustomerIdentity;
  let helpDeskId: string;
  let logos: InMemoryWidgetLogoStore;
  let logger: FakeAppLogger;

  beforeEach(async () => {
    world = new ProductGroupWorld();
    logos = new InMemoryWidgetLogoStore();
    logger = new FakeAppLogger();
    create = new CreateProductGroup(world.groups, world.policy, world.unitOfWork, world.contexts);
    rename = new RenameProductGroup(world.groups, world.policy, world.unitOfWork, world.contexts);
    remove = new DeleteProductGroup(world.groups, world.policy, world.unitOfWork, world.contexts, world.rules, { store: logos, logger });
    list = new ListProductGroups(world.groups, world.policy);
    get = new GetProductGroup(world.groups, world.products, world.trees, world.policy);
    configure = new ConfigureProductGroupCustomerIdentity(world.groups, world.policy, world.unitOfWork, world.contexts);
    helpDeskId = (await world.aProduct('Mesa de Ayuda', 'MDA')).id;
  });

  const refusers: [string, ActorRef][] = [
    ['a PRODUCT_ADMIN', productAdminOf('00000000-0000-7000-8000-0000000000aa')],
    ['a service', SERVICE],
    ['the system', SYSTEM],
  ];

  describe('CreateProductGroup', () => {
    it('creates a group with its name, recording an event stamped with the admin and the correlation that carries ids only', async () => {
      const { groupId } = expectOk(await create.execute({ actor: TENANT_ADMIN, name: '  Portal iBuilder ', correlationId: 'corr-1' }));
      const group = await world.group(groupId);
      expect(group.name).toBe('Portal iBuilder');
      expect(world.groups.outbox.map((e) => [e.type, e.actor, e.correlationId, e.payload])).toEqual([
        ['products.product-group-created', { type: 'AGENT', id: ADMIN_ID }, 'corr-1', { groupId }],
      ]);
    });

    it.each(refusers)('refuses %s, writing nothing', async (_, actor) => {
      expectErr(await create.execute({ actor, name: 'Portal' }), ProductAdministrationNotAllowedError);
      expect(world.groups.snapshots()).toEqual([]);
    });

    it('refuses a blank name', async () => {
      expect(expectErr(await create.execute({ actor: TENANT_ADMIN, name: '  ' }), InvalidProductGroupDataError).field).toBe('name');
      expect(world.groups.snapshots()).toEqual([]);
    });
  });

  describe('RenameProductGroup', () => {
    it('renames the group; the same name writes nothing', async () => {
      const group = await world.aGroup('Portal');
      expectOk(await rename.execute({ actor: TENANT_ADMIN, groupId: group.id.toUpperCase(), name: 'Portal Clientes' }));
      expect((await world.group(group.id)).name).toBe('Portal Clientes');
      expectOk(await rename.execute({ actor: TENANT_ADMIN, groupId: group.id, name: 'Portal Clientes' }));
      expect(world.groupEvents()).toEqual(['products.product-group-renamed']);
    });

    it('answers PRODUCT_GROUP_NOT_FOUND for an unknown group or a value that is not an id', async () => {
      expectErr(await rename.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID, name: 'X' }), ProductGroupNotFoundError);
      const error = expectErr(await rename.execute({ actor: TENANT_ADMIN, groupId: '<script>', name: 'X' }), ProductGroupNotFoundError);
      expect(error.message).not.toContain('<script>');
    });

    it('checks the policy before the group exists: a 403 says nothing about it', async () => {
      expectErr(await rename.execute({ actor: productAdminOf(helpDeskId), groupId: GHOST_ID, name: 'X' }), ProductAdministrationNotAllowedError);
    });
  });

  describe('DeleteProductGroup', () => {
    it('deletes the group and answers the ids of the aliases it took with it (for the rules to pause, §14)', async () => {
      const topics = await world.topicsOf(helpDeskId, [['Anomalía', null], ['Capacitación', null]]);
      const group = await world.aGroup('Portal', [helpDeskId]);
      const ctx = world.seedContext();
      const first = expectOk(group.addAlias({ productId: helpDeskId, topicId: topics['Anomalía'] ?? '', label: 'Anomalía' }, ctx));
      const second = expectOk(group.addAlias({ productId: helpDeskId, topicId: topics['Capacitación'] ?? '', label: 'Capacitación' }, ctx));
      expectOk(await world.groups.save(group));
      world.groups.outbox.length = 0;

      expect(expectOk(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id }))).toEqual({ removedAliasIds: [first, second] });
      expect((await world.groups.findById(group.id)).isNone()).toBe(true);
      expect(world.groupEvents()).toEqual(['products.product-group-deleted']);
      expect(world.rules.forgotten).toEqual([{ productId: helpDeskId, aliasIds: [first, second] }]);
    });

    /** A stored group whose own widget shows a light and a dark logo, both in the store. */
    const aGroupWithLogos = async (name: string) => {
      const group = await world.aGroup(name);
      const image = { contentType: 'image/webp' as const };
      const light = await logos.put(TEST_TENANT_ID, { ...image, bytes: Uint8Array.of(1) });
      const dark = await logos.put(TEST_TENANT_ID, { ...image, bytes: Uint8Array.of(2) });
      expectOk(group.configureWidgetAppearance({ logo: { light, dark } }, world.seedContext()));
      expectOk(await world.groups.save(group));
      world.groups.outbox.length = 0;
      return world.group(group.id);
    };

    it('deletes the stored logos of the group\'s widget once the deletion committed, as a product\'s (ADR-0107 §21), and those of no other group', async () => {
      const other = await aGroupWithLogos('Partners');
      const kept = logos.keys();
      const group = await aGroupWithLogos('Portal');
      expectOk(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id }));
      expect(logos.keys()).toEqual(kept);
      expect((await world.group(other.id)).widgetAppearance.logo).toBeDefined();
    });

    it('keeps the logos of a group it did not delete: a refused caller, or a unit of work that failed', async () => {
      const group = await aGroupWithLogos('Portal');
      const topics = await world.topicsOf(helpDeskId, [['Anomalía', null]]);
      expectOk(group.addMember(helpDeskId, world.seedContext()));
      expectOk(group.addAlias({ productId: helpDeskId, topicId: topics['Anomalía'] ?? '', label: 'Anomalía' }, world.seedContext()));
      expectOk(await world.groups.save(group));
      const kept = logos.keys();
      expectErr(await remove.execute({ actor: productAdminOf('00000000-0000-7000-8000-0000000000aa'), groupId: group.id }), ProductAdministrationNotAllowedError);
      world.rules.conflicts = 1;
      expectErr(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id }), ConcurrencyError);
      expect(logos.keys()).toEqual(kept);
    });

    it('still deletes the group when the store cannot remove a logo: the failure is logged without the reference, and the bytes are never served again', async () => {
      const group = await aGroupWithLogos('Portal');
      logos.failDeletes = true;
      expectOk(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id }));
      expect((await world.groups.findById(group.id)).isNone()).toBe(true);
      expect(logger.warnings).toEqual([
        { event: 'product_group_widget_logo_delete_failed', fields: { groupId: group.id } },
        { event: 'product_group_widget_logo_delete_failed', fields: { groupId: group.id } },
      ]);
    });

    it('pauses the rules naming its aliases product by product, and answers a conflict of one of them', async () => {
      const billingId = (await world.aProduct('Facturaciones', 'FAC')).id;
      const [ours, theirs] = [await world.topicsOf(helpDeskId, [['Anomalía', null]]), await world.topicsOf(billingId, [['Baja', null]])];
      const portal = await world.aGroup('Portal', [helpDeskId, billingId]);
      const partners = await world.aGroup('Partners', [helpDeskId]);
      const ctx = world.seedContext();
      const first = expectOk(portal.addAlias({ productId: helpDeskId, topicId: ours['Anomalía'] ?? '', label: 'Anomalía' }, ctx));
      const second = expectOk(portal.addAlias({ productId: billingId, topicId: theirs['Baja'] ?? '', label: 'Baja' }, ctx));
      const third = expectOk(portal.addAlias({ productId: helpDeskId, topicId: ours['Anomalía'] ?? '', label: 'Otra anomalía' }, ctx));
      expectOk(partners.addAlias({ productId: helpDeskId, topicId: ours['Anomalía'] ?? '', label: 'Anomalía' }, ctx));
      expectOk(await world.groups.save(portal));
      expectOk(await world.groups.save(partners));
      expectOk(await remove.execute({ actor: TENANT_ADMIN, groupId: portal.id }));
      expect(world.rules.forgotten).toEqual([
        { productId: helpDeskId, aliasIds: [first, third] },
        { productId: billingId, aliasIds: [second] },
      ]);
      world.rules.conflicts = 1;
      expectErr(await remove.execute({ actor: TENANT_ADMIN, groupId: partners.id }), ConcurrencyError);
    });

    it('frees the issuer of the deleted group for a product', async () => {
      const group = await world.aGroup('Portal');
      expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, ...identity }));
      expectOk(await remove.execute({ actor: TENANT_ADMIN, groupId: group.id }));
      const productIdentity = new ConfigureCustomerIdentity(world.products, new ProductConfigurationPolicy(), world.unitOfWork, world.contexts);
      expectOk(await productIdentity.execute({ actor: productAdminOf(helpDeskId), productId: helpDeskId, ...identity }));
    });

    it('answers PRODUCT_GROUP_NOT_FOUND for an unknown group, and refuses a non-admin first', async () => {
      expectErr(await remove.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID }), ProductGroupNotFoundError);
      expectErr(await remove.execute({ actor: SERVICE, groupId: GHOST_ID }), ProductAdministrationNotAllowedError);
    });
  });

  describe('ListProductGroups and GetProductGroup', () => {
    it('lists every group of the organization oldest first, with its members, alias count and whether its identity is configured', async () => {
      const first = await world.aGroup('Portal', [helpDeskId]);
      const second = await world.aGroup('Partners');
      expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: second.id, ...identity }));
      expect(expectOk(await list.execute({ actor: TENANT_ADMIN }))).toEqual([
        { id: first.id, name: 'Portal', memberIds: [helpDeskId], aliasCount: 0, customerIdentityConfigured: false },
        { id: second.id, name: 'Partners', memberIds: [], aliasCount: 0, customerIdentityConfigured: true },
      ]);
    });

    it.each(refusers)('refuses to list or read to %s', async (_, actor) => {
      const group = await world.aGroup('Portal');
      expectErr(await list.execute({ actor }), ProductAdministrationNotAllowedError);
      expectErr(await get.execute({ actor, groupId: group.id }), ProductAdministrationNotAllowedError);
    });

    it('reads one group with its identity and its aliases in order, each marked available or not (§10)', async () => {
      const implementationId = (await world.aProduct('Implementación', 'IMP')).id;
      const helpDesk = await world.topicsOf(helpDeskId, [['Anomalía', null], ['Capacitación', null]]);
      const implementation = await world.topicsOf(implementationId, [['Nueva Obra', null]]);
      const group = await world.aGroup('Portal', [helpDeskId, implementationId]);
      const ctx = world.seedContext();
      const anomaly = expectOk(group.addAlias({ productId: helpDeskId, topicId: helpDesk['Anomalía'] ?? '', label: 'Anomalía en el sistema' }, ctx));
      const training = expectOk(group.addAlias({ productId: helpDeskId, topicId: helpDesk['Capacitación'] ?? '', label: 'Capacitación' }, ctx));
      const newWork = expectOk(group.addAlias({ productId: implementationId, topicId: implementation['Nueva Obra'] ?? '', label: 'Nueva Obra' }, ctx));
      expectOk(await world.groups.save(group));
      await world.archiveTopic(helpDesk['Capacitación'] ?? '');
      await world.deactivate(implementationId);
      expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, ...identity }));

      const view = expectOk(await get.execute({ actor: TENANT_ADMIN, groupId: group.id.toUpperCase() }));
      expect(view).toMatchObject({ id: group.id, name: 'Portal', memberIds: [helpDeskId, implementationId], customerIdentity: { ...identity, publicKeys: [], allowedOrigins: [] } });
      expect(view.aliases).toEqual([
        { id: anomaly, productId: helpDeskId, topicId: helpDesk['Anomalía'], label: 'Anomalía en el sistema', available: true },
        { id: training, productId: helpDeskId, topicId: helpDesk['Capacitación'], label: 'Capacitación', available: false },
        { id: newWork, productId: implementationId, topicId: implementation['Nueva Obra'], label: 'Nueva Obra', available: false },
      ]);
    });

    it('answers PRODUCT_GROUP_NOT_FOUND for an unknown group', async () => {
      expectErr(await get.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID }), ProductGroupNotFoundError);
      expectErr(await get.execute({ actor: TENANT_ADMIN, groupId: 'nope' }), ProductGroupNotFoundError);
    });
  });

  describe('ConfigureProductGroupCustomerIdentity', () => {
    it('configures the identity with an event that names no issuer and no URL; the same configuration records nothing', async () => {
      const group = await world.aGroup('Portal');
      expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, ...identity, algorithms: ['ES256'], allowedOrigins: ['https://app.example.com'] }));
      expect((await world.group(group.id)).customerIdentity).toEqual({ ...identity, publicKeys: [], algorithms: ['ES256'], allowedOrigins: ['https://app.example.com'] });
      expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, ...identity, algorithms: ['ES256'], allowedOrigins: ['https://app.example.com'] }));
      expect(world.groups.outbox.map((e) => [e.type, e.payload])).toEqual([['products.product-group-customer-identity-configured', { groupId: group.id }]]);
    });

    it('refuses an unusable configuration, writing nothing', async () => {
      const group = await world.aGroup('Portal');
      expect(expectErr(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, issuer: identity.issuer, jwksUri: 'http://10.0.0.5/jwks.json' }), InvalidCustomerIdentityError).field).toBe('jwksUri');
      expect(world.groupEvents()).toEqual([]);
    });

    it('refuses an issuer a product already uses, and one another group uses (§1)', async () => {
      const productIdentity = new ConfigureCustomerIdentity(world.products, new ProductConfigurationPolicy(), world.unitOfWork, world.contexts);
      expectOk(await productIdentity.execute({ actor: productAdminOf(helpDeskId), productId: helpDeskId, ...identity }));
      const group = await world.aGroup('Portal');
      expectErr(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, ...identity }), CustomerIssuerTakenError);

      const other = { issuer: 'https://auth.partners.example.com', jwksUri: 'https://auth.partners.example.com/jwks.json' };
      expectOk(await configure.execute({ actor: TENANT_ADMIN, groupId: group.id, ...other }));
      const second = await world.aGroup('Partners');
      expectErr(await configure.execute({ actor: TENANT_ADMIN, groupId: second.id, ...other }), CustomerIssuerTakenError);
      expect((await world.group(second.id)).customerIdentity).toBeNull();
    });

    it('refuses a PRODUCT_ADMIN, and answers PRODUCT_GROUP_NOT_FOUND for an unknown group', async () => {
      expectErr(await configure.execute({ actor: productAdminOf(helpDeskId), groupId: GHOST_ID, ...identity }), ProductAdministrationNotAllowedError);
      expectErr(await configure.execute({ actor: TENANT_ADMIN, groupId: GHOST_ID, ...identity }), ProductGroupNotFoundError);
    });
  });
});
