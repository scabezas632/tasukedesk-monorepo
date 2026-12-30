import { productsEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { fromBinary, toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { CustomerIssuerTakenError, ProductPrefixTakenError } from '../../../domain/product.errors.js';
import { Product } from '../../../domain/product.js';
import { ProductGroupSchema } from '../product-group.schema.js';
import type { ProductGroupDoc } from '../product-group.schema.js';
import { ProductSchema } from '../product.schema.js';
import type { ProductDoc } from '../product.schema.js';
import { MongoProductRepository } from '../mongo-product.repository.js';
import { MongoProductWidgetAppearances } from '../../product-widget-appearances.js';
import { productRepositoryContract } from './product.repository.contract.js';
import { OTHER_TENANT_ID, TEST_TENANT_ID, inTenant, scoped, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';
import { testDirectory } from '../../../../../test/support/directory.js';
import type { MongoGlobalDirectory } from '../../../../shared/infrastructure/directory/mongo-global-directory.js';
import type { DirectoryModels } from '../../../../shared/infrastructure/directory/directory.schema.js';
import { ConcurrencyError } from '../../../../shared/kernel/domain-error.js';
import { Err } from '../../../../shared/kernel/result.js';
import { NO_MCP_ACTIONS, mcpActionsOf } from '../../../../shared/kernel/mcp-actions.js';
import type { Result } from '../../../../shared/kernel/result.js';

describe('MongoProductRepository', () => {
  let db: TestDatabase;
  let products: Model<ProductDoc>;
  let groups: Model<ProductGroupDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoProductRepository;
  let unitOfWork: MongoTransactionRunner;
  let directory: DirectoryModels;
  let resetDirectory: () => Promise<void>;
  let globalDirectory: MongoGlobalDirectory;

  beforeAll(async () => {
    db = await openTestDatabase();
    const built = await testDirectory(db);
    [directory, resetDirectory, globalDirectory] = [built.models, built.reset, built.directory];
    unitOfWork = new MongoTransactionRunner(db.connection);
    products = db.connection.model<ProductDoc>('Product', ProductSchema);
    groups = db.connection.model<ProductGroupDoc>('ProductGroup', ProductGroupSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([products.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(productsEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoProductRepository(scoped(products), new AggregateWriter(unitOfWork, outbox, new OutboxMapper(schemas)), built.directory);
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([products.deleteMany({}), groups.deleteMany({}), outbox.deleteMany({}), resetDirectory()]);
  };

  productRepositoryContract(() => Promise.resolve({ repository, reset }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()); // one id sequence: two products never share an id
  const system = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  const aProduct = (prefix: string, name = 'iBuilder'): Product => expectOk(Product.create({ name, prefix, timeZone: 'America/Santiago' }, system()));

  it('removes a deleted product and its directory entry with its event, in its tenant only, refusing a stale one (ADR-0115 §3)', async () => {
    await reset();
    const kept = aProduct('KEP');
    expectOk(await repository.save(kept));
    expectOk(await repository.save(aProduct('IBU')));
    const product = (await repository.findByPrefix('IBU')).unwrap();
    const stale = (await repository.findById(product.id)).unwrap();
    product.delete(system());
    expectOk(await repository.save(product));
    expect((await repository.findById(product.id)).isNone()).toBe(true);
    expect(await directory.products.countDocuments({ _id: toBinary(product.id) })).toBe(0);
    expect((await repository.findById(kept.id)).isSome()).toBe(true);
    expect(await directory.products.countDocuments({ _id: toBinary(kept.id) })).toBe(1);
    expect((await outbox.find({ type: 'products.product-deleted' }).lean()).map((r) => [fromBinary(r.aggregateId), r.payload])).toEqual([[product.id, { productId: product.id }]]);
    stale.delete(system());
    expectErr(await repository.save(stale), ConcurrencyError);
  });

  it('writes the event with the aggregate, validated against the products contracts, without the name', async () => {
    await reset();
    const product = aProduct('IBU', 'Secret product name');
    expectOk(await repository.save(product));
    const rows = await outbox.find().lean();
    expect(rows.map((r) => [r.type, r.aggregateType, fromBinary(r.aggregateId)])).toEqual([['products.product-created', 'Product', product.id]]);
    expect(JSON.stringify(rows)).not.toContain('Secret product name');
  });

  it('stores the id as a BSON UUID and nothing else that identifies a person', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(await repository.save(product));
    const raw = await products.collection.findOne({});
    expect((raw?._id as unknown as { sub_type: number }).sub_type).toBe(4); // Binary subtype 4: UUID, never text (ADR-0018)
    expect(Object.keys(raw ?? {}).sort()).toEqual(['_id', 'acknowledgement', 'active', 'brand', 'brandHighlight', 'brandTasuCategory', 'customerIdentity', 'escalationNotice', 'mcpActions', 'mcpContent', 'name', 'prefix', 'publicPages', 'receivesInternalRequests', 'replySettings', 'satisfactionSurvey', 'signatureFiles', 'sla', 'slaPolicies', 'slaTimeline', 'tenantId', 'timeInStatusReport', 'version', 'widget']); // the configuration of the customer token verification, of the replies, of the notices, of the CSAT survey, of the SLA, of the time in status report, of the widget appearance, of the internal requests and of the MCP content and action switches is not personal data
    expect(raw?.['customerIdentity']).toBeNull();
    // ADR-0060: the ids of the SLA policies are BSON UUIDs too.
    const policies = raw?.['slaPolicies'] as { defaultPolicyId: { sub_type: number }; policies: { id: { sub_type: number }; name: string }[] };
    expect([policies.defaultPolicyId.sub_type, ...policies.policies.map((p) => p.id.sub_type)]).toEqual([4, 4]);
    expect(policies.policies.map((p) => p.name)).toEqual(['Estándar']);
  });

  it('refuses to load a product whose stored satisfaction scale is corrupt (ADR-0086)', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(
      product.configureSatisfactionSurvey(
        {
          enabled: false,
          delayHours: 24,
          frequencyCapDays: 7,
          scale: 'THUMBS',
          lowRatingReasons: [],
          lowRatingBellEnabled: true,
          template: null,
        },
        system(),
      ),
    );
    expectOk(await repository.save(product));
    await products.collection.updateOne({}, { $set: { 'satisfactionSurvey.scale': 'STARS' } });
    await expect(repository.findById(product.id)).rejects.toThrow(/corrupt satisfaction survey/);
  });

  it('reads the satisfaction survey settings stored before the exclusion list (ADR-0086 §11) as excluding nothing, without a migration', async () => {
    await reset();
    const product = aProduct('IBU');
    const [company, topic] = ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000f1'];
    expectOk(
      product.configureSatisfactionSurvey(
        { enabled: false, delayHours: 24, frequencyCapDays: 7, scale: 'THUMBS', lowRatingReasons: [], lowRatingBellEnabled: true, excludedCompanyIds: [company], excludedTopicIds: [topic], template: null },
        system(),
      ),
    );
    expectOk(await repository.save(product));
    const raw = await products.collection.findOne({});
    expect(raw?.['satisfactionSurvey']?.['excludedCompanyIds']?.[0]?.sub_type).toBe(4); // BSON UUID, never text
    expect((await repository.findById(product.id)).unwrap().satisfactionSurvey).toMatchObject({ excludedCompanyIds: [company], excludedTopicIds: [topic] });
    await products.collection.updateOne({}, { $unset: { 'satisfactionSurvey.excludedCompanyIds': '', 'satisfactionSurvey.excludedTopicIds': '' } });
    expect((await repository.findById(product.id)).unwrap().satisfactionSurvey).toMatchObject({ excludedCompanyIds: [], excludedTopicIds: [] });
  });

  it('reads a product document stored before ADR-0135, without the first-response switch, as measuring it, and stores it once changed, without a migration', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(await repository.save(product));
    await products.collection.updateOne({}, { $unset: { 'sla.measureFirstResponse': '' } });
    expect(Object.keys((await products.collection.findOne({}))?.['sla'] ?? {})).not.toContain('measureFirstResponse');
    const reloaded = (await repository.findById(product.id)).unwrap();
    expect(reloaded.sla.measureFirstResponse).toBe(true);
    expectOk(reloaded.configureSla({ ...reloaded.sla, measureFirstResponse: false }, system()));
    expectOk(await repository.save(reloaded));
    expect((await products.collection.findOne({}))?.['sla']?.['measureFirstResponse']).toBe(false);
    expect((await repository.findById(product.id)).unwrap().sla.measureFirstResponse).toBe(false);
  });

  it('reads a product document stored before ADR-0136, without the teams without a take clock, as having none, and stores them once changed, without a migration', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(await repository.save(product));
    await products.collection.updateOne({}, { $unset: { 'sla.unmeasuredTakeTeamIds': '' } });
    expect(Object.keys((await products.collection.findOne({}))?.['sla'] ?? {})).not.toContain('unmeasuredTakeTeamIds');
    const reloaded = (await repository.findById(product.id)).unwrap();
    expect(reloaded.sla.unmeasuredTakeTeamIds).toEqual([]);
    const team = '00000000-0000-7000-8000-0000000000b2';
    expectOk(reloaded.configureSla({ ...reloaded.sla, unmeasuredTakeTeamIds: [team] }, system()));
    expectOk(await repository.save(reloaded));
    expect((await products.collection.findOne({}))?.['sla']?.['unmeasuredTakeTeamIds']).toEqual([team]);
    expect((await repository.findById(product.id)).unwrap().sla.unmeasuredTakeTeamIds).toEqual([team]);
  });

  it('reads a product document stored before ADR-0107, without a widget appearance, as inheriting everything, without a migration', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(product.configureWidgetAppearance({ radius: 4 }, system()));
    expectOk(await repository.save(product));
    await products.collection.updateOne({}, { $unset: { widget: '' } });
    expect(Object.keys((await products.collection.findOne({})) ?? {})).not.toContain('widget');
    const reloaded = (await repository.findById(product.id)).unwrap();
    expect(reloaded.toSnapshot().widgetAppearance).toBeNull();
    expect(reloaded.widgetAppearance).toEqual({});
  });

  it('reads a product document stored before ADR-0104, without the MCP content switches or with some of them, as off kind by kind, without a migration', async () => {
    await reset();
    const product = aProduct('IBU');
    product.configureMcpContent({ conversation: true, internalNotes: true, escalationDialogue: true, ticketData: true, attachments: true }, system());
    expectOk(await repository.save(product));
    expect((await products.collection.findOne({}))?.['mcpContent']).toEqual({ conversation: true, internalNotes: true, escalationDialogue: true, ticketData: true, attachments: true });
    await products.collection.updateOne({}, { $unset: { 'mcpContent.internalNotes': '', 'mcpContent.ticketData': '', 'mcpContent.attachments': '' } });
    expect((await repository.findById(product.id)).unwrap().mcpContent).toEqual({ conversation: true, internalNotes: false, escalationDialogue: true, ticketData: false, attachments: false });
    await products.collection.updateOne({}, { $unset: { mcpContent: '' } });
    expect((await repository.findById(product.id)).unwrap().mcpContent).toEqual({ conversation: false, internalNotes: false, escalationDialogue: false, ticketData: false, attachments: false });
  });

  it('reads a product document stored before ADR-0153, without the MCP action switches, as off, without a migration', async () => {
    await reset();
    const product = aProduct('IBU');
    product.configureMcpActions(mcpActionsOf({ reply: true }), system());
    expectOk(await repository.save(product));
    expect((await products.collection.findOne({}))?.['mcpActions']).toEqual({ reply: true, editTicket: false, internalNote: false, escalate: false, linearIssue: false });
    await products.collection.updateOne({}, { $unset: { mcpActions: '' } });
    expect((await repository.findById(product.id)).unwrap().mcpActions).toEqual(NO_MCP_ACTIONS);
  });

  it('reads a product document stored with only reply (ADR-0153, before ADR-0156) with the four groups off, without a migration', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(await repository.save(product));
    await products.collection.updateOne({}, { $set: { mcpActions: { reply: true } } });
    expect((await repository.findById(product.id)).unwrap().mcpActions).toEqual({ ...NO_MCP_ACTIONS, reply: true });
  });

  it('reads a product document stored before ADR-0110, without the internal requests flag, as not receiving them, without a migration', async () => {
    await reset();
    const product = aProduct('IBU');
    product.configureInternalRequests(true, system());
    expectOk(await repository.save(product));
    expect((await products.collection.findOne({}))?.['receivesInternalRequests']).toBe(true);
    await products.collection.updateOne({}, { $unset: { receivesInternalRequests: '' } });
    expect(Object.keys((await products.collection.findOne({})) ?? {})).not.toContain('receivesInternalRequests');
    expect((await repository.findById(product.id)).unwrap().receivesInternalRequests).toBe(false);
  });

  it('keeps an empty widget appearance when a product goes back to inheriting everything (R3-001: minimize off)', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(product.configureWidgetAppearance({ radius: 4 }, system()));
    expectOk(await repository.save(product));
    const configured = (await repository.findById(product.id)).unwrap();
    expectOk(configured.configureWidgetAppearance({}, system()));
    expectOk(await repository.save(configured));
    expect((await products.collection.findOne({}))?.['widget']).toEqual({});
    const reloaded = (await repository.findById(product.id)).unwrap();
    expect(reloaded.toSnapshot().widgetAppearance).toEqual({});
    expect(reloaded.widgetAppearance).toEqual({});
  });

  it('lists the own widget options of every product, then of every product group (ADR-0116 §5), of the organization and only of it, for an organization change (ADR-0107 §22)', async () => {
    await reset();
    const styled = aProduct('IBU', 'Styled');
    expectOk(styled.configureBrand({ colors: { light: { surface: '#dddddd' } }, radius: 9 }, system()));
    expectOk(styled.configureWidgetAppearance({ radius: 4 }, system())); // over the brand (ADR-0163 §3)
    expectOk(await repository.save(styled));
    const plain = aProduct('PLN', 'Plain');
    expectOk(await repository.save(plain));
    await inTenant(OTHER_TENANT_ID, async () => {
      const foreign = expectOk(Product.create({ name: 'Foreign', prefix: 'FOR', timeZone: 'America/Santiago' }, contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: OTHER_TENANT_ID, reason: 'test' } }))));
      expectOk(await repository.save(foreign));
    });
    const groupId = '00000000-0000-7000-8000-0000000009a1';
    const group = { _id: toBinary(groupId), name: 'Portal', members: [], customerIdentity: null, aliases: [], createdAt: new Date(), updatedAt: new Date(), version: 1 };
    await groups.collection.insertMany([
      { ...group, tenantId: toBinary(TEST_TENANT_ID), widgetAppearance: { radius: 8 } },
      { ...group, _id: toBinary('00000000-0000-7000-8000-0000000009a2'), tenantId: toBinary(OTHER_TENANT_ID), widgetAppearance: null },
    ] as never); // stored as the group repository writes them, the other organization's included
    const rows = await new MongoProductWidgetAppearances(scoped(products), scoped(groups)).all();
    expect(rows).toEqual([
      { productId: styled.id, productName: 'Styled', options: { colors: { light: { surface: '#dddddd' } }, radius: 4 } },
      { productId: plain.id, productName: 'Plain', options: {} },
      { productId: groupId, productName: 'Portal', options: { radius: 8 } },
    ]);
  });

  it('keeps the highlight of the brand beside it, where an earlier version, which refuses a colour it does not know, never reads it (ADR-0182 §1)', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(product.configureBrand({ colors: { light: { accent: '#0f766e', highlight: '#ffc53d' }, dark: { highlight: '#ffb020' } } }, system()));
    expectOk(await repository.save(product));
    const raw = await products.collection.findOne({});
    expect([raw?.['brand'], raw?.['brandHighlight']]).toEqual([{ colors: { light: { accent: '#0f766e' } } }, { light: '#ffc53d', dark: '#ffb020' }]);
    const reloaded = (await repository.findById(product.id)).unwrap();
    expect(reloaded.brand).toEqual(product.brand);
    const [row] = await new MongoProductWidgetAppearances(scoped(products), scoped(groups)).all();
    expect(row?.options).toEqual({ colors: { light: { accent: '#0f766e' } } });
    expectOk(reloaded.configureBrand({ colors: { light: { accent: '#0f766e' } } }, system()));
    expectOk(await repository.save(reloaded));
    expect((await products.collection.findOne({}))?.['brandHighlight']).toBeNull();
  });

  it('keeps the category of Tasu beside the brand too, and forgets it when it is no longer chosen (ADR-0185 §1)', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(product.configureBrand({ tasuCategory: 'construction' }, system()));
    expectOk(await repository.save(product));
    const raw = await products.collection.findOne({});
    expect([raw?.['brand'] ?? {}, raw?.['brandTasuCategory']]).toEqual([{}, 'construction']);
    const reloaded = (await repository.findById(product.id)).unwrap();
    expect(reloaded.brand).toEqual({ tasuCategory: 'construction' });
    expectOk(reloaded.configureBrand({}, system()));
    expectOk(await repository.save(reloaded));
    expect((await products.collection.findOne({}))?.['brandTasuCategory']).toBeNull();
    expect((await repository.findById(product.id)).unwrap().brand).toEqual({});
  });

  it('forgets what the brand had when only the category of Tasu is left in it (ADR-0185 §1)', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(product.configureBrand({ radius: 4 }, system()));
    expectOk(await repository.save(product));
    const reloaded = (await repository.findById(product.id)).unwrap();
    expectOk(reloaded.configureBrand({ tasuCategory: 'construction' }, system()));
    expectOk(await repository.save(reloaded));
    expect((await repository.findById(product.id)).unwrap().brand).toEqual({ tasuCategory: 'construction' });
  });

  it('never writes the appearance of before the brand, which earlier versions read, and names its logos as kept (ADR-0163, migration)', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(product.configureBrand({ radius: 4, logo: { light: 'shared' } }, system()));
    expectOk(await repository.save(product));
    expect(Object.keys((await products.collection.findOne({})) ?? {})).not.toContain('widgetAppearance');
    const legacy = { radius: 4, theme: 'dark', logo: { light: 'shared' } };
    await products.collection.updateOne({}, { $set: { widgetAppearance: legacy } });
    const reloaded = (await repository.findById(product.id)).unwrap();
    expect(reloaded.widgetAppearance).toEqual({});
    expectOk(reloaded.configureBrand({ radius: 6 }, system()));
    expect(reloaded.namedLogos).toEqual(['shared']);
    expectOk(await repository.save(reloaded));
    expect((await products.collection.findOne({}))?.['widgetAppearance']).toEqual(legacy);
  });

  it('refuses to read a stored widget appearance the parser would not accept: corruption, not inheritance', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(product.configureWidgetAppearance({ radius: 4 }, system()));
    expectOk(await repository.save(product));
    await products.collection.updateOne({}, { $set: { 'widget.radius': 99 } });
    await expect(repository.findById(product.id)).rejects.toThrow('corrupt widget appearance');
  });

  it('reads the satisfaction survey settings stored before ADR-0089 as showing the report to PRODUCT_ADMIN only, without a migration', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(
      product.configureSatisfactionSurvey(
        { enabled: false, delayHours: 24, frequencyCapDays: 7, scale: 'THUMBS', lowRatingReasons: [], lowRatingBellEnabled: true, reportMinimumRole: 'AGENT', template: null },
        system(),
      ),
    );
    expectOk(await repository.save(product));
    expect((await repository.findById(product.id)).unwrap().satisfactionSurvey.reportMinimumRole).toBe('AGENT');
    await products.collection.updateOne({}, { $unset: { 'satisfactionSurvey.reportMinimumRole': '' } });
    expect((await repository.findById(product.id)).unwrap().satisfactionSurvey.reportMinimumRole).toBe('PRODUCT_ADMIN');
  });

  it('reads the low-rating reasons stored before ADR-0089 as active, without a migration', async () => {
    await reset();
    const product = aProduct('IBU');
    const reasonId = '00000000-0000-7000-8000-0000000000c5';
    expectOk(
      product.configureSatisfactionSurvey(
        { enabled: false, delayHours: 24, frequencyCapDays: 7, scale: 'THUMBS', lowRatingReasons: [{ id: reasonId, text: 'Slow', archived: true }], lowRatingBellEnabled: true, template: null },
        system(),
      ),
    );
    expectOk(await repository.save(product));
    await products.collection.updateOne({}, { $unset: { 'satisfactionSurvey.lowRatingReasons.0.archived': '' } });
    expect((await repository.findById(product.id)).unwrap().satisfactionSurvey.lowRatingReasons).toEqual([{ id: reasonId, text: 'Slow', archived: false }]);
  });

  it('refuses to load a product whose stored minimum role for the CSAT report is corrupt (ADR-0089)', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(
      product.configureSatisfactionSurvey(
        { enabled: false, delayHours: 24, frequencyCapDays: 7, scale: 'THUMBS', lowRatingReasons: [], lowRatingBellEnabled: true, template: null },
        system(),
      ),
    );
    expectOk(await repository.save(product));
    await products.collection.updateOne({}, { $set: { 'satisfactionSurvey.reportMinimumRole': 'OWNER' } });
    await expect(repository.findById(product.id)).rejects.toThrow(/corrupt satisfaction survey/);
  });

  it('reads the reply settings stored before ADR-0073 as quoting nothing, without a migration', async () => {
    await reset();
    const product = aProduct('IBU');
    expectOk(product.configureReplySettings({ undoWindowSeconds: 30, senderName: 'PRODUCT_ONLY', signature: null, customerLanguage: 'en', quoteMode: 'LAST_CUSTOMER_MESSAGE' }, system()));
    expectOk(await repository.save(product));
    await products.collection.updateOne({}, { $unset: { 'replySettings.quoteMode': '' } });

    const reloaded = (await repository.findById(product.id)).unwrap();
    expect(reloaded.replySettings).toEqual({ undoWindowSeconds: 30, senderName: 'PRODUCT_ONLY', signature: null, customerLanguage: 'en', quoteMode: 'NONE' });
  });

  it('marks a stored signature as markdown (ADR-0087 §1, the marker of migration 2026-10-30-001) and keeps the ids of its files as BSON UUIDs', async () => {
    await reset();
    const product = aProduct('IBU');
    const logo = '01900000-0000-7000-8000-00000000f001';
    expectOk(product.attachSignatureFile({ id: logo, size: 2048 }, system()));
    expectOk(product.configureReplySettings({ undoWindowSeconds: 30, senderName: 'PRODUCT_ONLY', signature: `![Acme](attachment:${logo})`, customerLanguage: 'en', quoteMode: 'NONE' }, system()));
    expectOk(await repository.save(product));
    const raw = await products.collection.findOne({});
    expect(raw?.['replySettings']).toMatchObject({ signature: `![Acme](attachment:${logo})`, signatureFormat: 'MARKDOWN' });
    const files = raw?.['signatureFiles'] as { id: { sub_type: number }; size: number }[];
    expect(files.map((file) => [file.id.sub_type, file.size])).toEqual([[4, 2048]]);
    expect((await repository.findById(product.id)).unwrap().signatureFiles).toEqual([{ id: logo, size: 2048 }]);
  });

  it('has exactly one unique index besides _id, the prefix per tenant: the customer issuer is unique in the global directory instead (ADR-0030 §3, §6)', async () => {
    const unique = (await products.collection.indexes()).filter((i) => i.unique === true && i.name !== '_id_');
    expect(unique.map((i) => i.key)).toEqual([{ tenantId: 1, prefix: 1 }]);
  });

  describe('its entry in the global directory (ADR-0030 §3)', () => {
    const configured = (product: Product, issuer: string, allowedOrigins: string[] = []): Product => {
      expectOk(product.configureCustomerIdentity({ issuer, jwksUri: 'https://auth.acme.example.com/jwks.json', allowedOrigins }, system()));
      return product;
    };
    const entryOf = async (productId: string) => {
      const doc = await directory.products.findById(productId).lean();
      return doc === null ? null : { tenantId: fromBinary(doc.tenantId), active: doc.active, allowedOrigins: doc.allowedOrigins };
    };

    it('is written with the product: its tenant, whether it is active and the origins of its widget', async () => {
      await reset();
      const product = aProduct('IBU');
      expectOk(await repository.save(product));
      expect(await entryOf(product.id)).toEqual({ tenantId: TEST_TENANT_ID, active: true, allowedOrigins: [] });
      const reloaded = configured((await repository.findById(product.id)).unwrap(), 'https://auth.acme.example.com', ['https://app.acme.example.com']);
      expectOk(await repository.save(reloaded));
      expect(await entryOf(product.id)).toEqual({ tenantId: TEST_TENANT_ID, active: true, allowedOrigins: ['https://app.acme.example.com'] });
      expect((await directory.customerIssuers.find().lean()).map((doc) => [doc._id, doc.ownerKind, doc.productId === undefined ? undefined : fromBinary(doc.productId)])).toEqual([['https://auth.acme.example.com', 'PRODUCT', product.id]]);
    });

    it('is not written when the unit of work of the product rolls back: no orphan entry', async () => {
      await reset();
      const product = configured(aProduct('IBU'), 'https://auth.acme.example.com');
      await unitOfWork.run(async (): Promise<Result<void, string>> => {
        expectOk(await repository.save(product));
        return Err('rolled back');
      });
      expect([await products.countDocuments(), await directory.products.countDocuments(), await directory.customerIssuers.countDocuments()]).toEqual([0, 0, 0]);
    });

    it('refuses an issuer that a product of ANOTHER tenant holds, storing nothing of the rival (ADR-0030 §6)', async () => {
      await reset();
      expectOk(await repository.save(configured(aProduct('IBU'), 'https://auth.acme.example.com')));
      const rival = await inTenant(OTHER_TENANT_ID, async () => {
        const product = configured(aProduct('IBU'), 'https://auth.acme.example.com'); // the same prefix is fine in another tenant (ADR-0030 §5)
        expectErr(await repository.save(product), CustomerIssuerTakenError);
        return product;
      });
      expect(await products.countDocuments({ _id: toBinary(rival.id) })).toBe(0);
      expect([await entryOf(rival.id), await outbox.countDocuments({ aggregateId: toBinary(rival.id) })]).toEqual([null, 0]);
    });

    it('refuses an issuer a product group holds, in this tenant or another, storing nothing of the product (ADR-0116 §1)', async () => {
      await reset();
      const GROUP = '00000000-0000-7000-8000-0000000000d1';
      await inTenant(OTHER_TENANT_ID, () => globalDirectory.recordGroup({ groupId: GROUP, allowedOrigins: [], issuer: 'https://auth.suite.example.com' }));
      const product = configured(aProduct('IBU'), 'https://auth.suite.example.com');
      expectErr(await repository.save(product), CustomerIssuerTakenError);
      expect([await products.countDocuments(), await entryOf(product.id), await outbox.countDocuments()]).toEqual([0, null, 0]);
      await globalDirectory.recordGroup({ groupId: '00000000-0000-7000-8000-0000000000d2', allowedOrigins: [], issuer: 'https://auth.own-suite.example.com' });
      expectErr(await repository.save(configured(aProduct('IBU'), 'https://auth.own-suite.example.com')), CustomerIssuerTakenError);
      expect((await directory.customerIssuers.findById('https://auth.suite.example.com').lean())?.ownerKind).toBe('GROUP');
    });
  });

  // Two admins that both found the issuer free and both take it: only the unique index can stop that.
  it('lets exactly one of two concurrent products take the same issuer, leaving the loser without its event', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const [a, b] = [aProduct('AAA'), aProduct('BBB')];
      expectOk(await repository.save(a));
      expectOk(await repository.save(b));
      const [la, lb] = [(await repository.findById(a.id)).unwrap(), (await repository.findById(b.id)).unwrap()];
      for (const product of [la, lb]) expectOk(product.configureCustomerIdentity({ issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/jwks.json' }, system()));
      const results = await Promise.all([repository.save(la), repository.save(lb)]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expectErr(results.find((r) => r.isErr()) as (typeof results)[number], CustomerIssuerTakenError);
      expect(await products.countDocuments({ 'customerIdentity.issuer': 'https://auth.acme.example.com' })).toBe(1);
      expect(await outbox.countDocuments({ type: 'products.customer-identity-configured' })).toBe(1); // the loser's transaction rolled its event back
    }
  });

  it('refuses a taken prefix without leaving an outbox row, and only the second of two concurrent creations loses', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const prefix = ['AAA', 'BBB', 'CCC', 'DDD', 'EEE'][round] as string;
      const results = await Promise.all([repository.save(aProduct(prefix)), repository.save(aProduct(prefix))]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expect(expectErr(results.find((r) => r.isErr()) as (typeof results)[number], ProductPrefixTakenError).prefix).toBe(prefix);
      expect(await products.countDocuments({ prefix })).toBe(1);
      expect(await outbox.countDocuments({})).toBe(1); // the loser's transaction rolled its event back
    }
  });
});
