import { ticketingEventSchemas } from '@tasuke/contracts';
import { mongo } from 'mongoose';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { documentsRead, openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectErr, expectOk } from '../../../../../test/support/result.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { BusinessCalendar } from '../../../../shared/kernel/business-calendar.js';
import { Ticket } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { TicketAlreadyExistsError } from '../../../domain/ticketing.errors.js';
import type { TicketOrigin } from '../../../domain/ticket-vocabulary.js';
import { StatusCategory } from '../../../../shared/kernel/status-category.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { ASSIGNED_TO_SORT, assignedToFilter, externalIdFilter, followUpFilter, MongoTicketRepository, splitFilter } from '../mongo-ticket.repository.js';
import { COMPANY, CONTACT, PRODUCT, STATUS, TEAM, ticketRepositoryContract } from './ticket.repository.contract.js';
import { scoped, TEST_TENANT_ID, contextOfCurrentTenant } from '../../../../../test/support/tenant.js';

const CANARY_EMAIL = 'canary-ticket@example.test';
const CANARY_NAME = 'Canary Ticket Person';

describe('MongoTicketRepository', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let outbox: Model<OutboxDoc>;
  let repository: MongoTicketRepository;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    await Promise.all([tickets.init(), outbox.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoTicketRepository(scoped(tickets), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([tickets.deleteMany({}), outbox.deleteMany({})]);
  };

  ticketRepositoryContract(() => Promise.resolve({ repository, reset, outboxRows: () => outbox.countDocuments({}) }));

  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()); // one id sequence: two tickets never share an id
  const system = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  let sequence = 1000;
  const aTicket = (externalId?: string, sequenceOverride?: number, origin?: TicketOrigin): Ticket => {
    sequence += 1;
    return expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequenceOverride ?? sequence)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: CANARY_NAME, email: CANARY_EMAIL, companyId: COMPANY },
          firstMessageId: system().nextId(),
          firstMessageBody: 'My invoice is wrong',
          ...(externalId === undefined ? {} : { externalId }),
          ...(origin === undefined ? {} : { origin }),
        },
        system(),
      ),
    );
  };

  const aTicketFrom = (origin: TicketOrigin): Ticket => aTicket(undefined, undefined, origin);

  // Retention (Ley 21.719, Phase 4, ADR-0021): the anonymizer clears the snapshot of the contact in one place.
  it('keeps the personal data of the contact under `contact.pii`, so one update can clear it, and nowhere else', async () => {
    await reset();
    const ticket = aTicket('ext-pii');
    expectOk(await repository.save(ticket));
    const raw = await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never);
    expect(raw).toMatchObject({ contact: { pii: { displayName: CANARY_NAME, email: CANARY_EMAIL } } });
    const { contact, ...rest } = raw as unknown as { contact: { pii: unknown; companyId: unknown } };
    expect(JSON.stringify({ ...rest, contact: { companyId: contact.companyId } })).not.toMatch(/canary/i);
    expect(JSON.stringify(await outbox.find({}).lean())).not.toMatch(/canary|ext-pii/i); // and no event carries it
  });

  // ADR-0039: the subject and the excerpt are personal data of the ticket, kept together under `pii` so that the anonymizer of Phase 4 clears them in one update.
  it('keeps the subject and the excerpt under `pii`, and nowhere else outside of `contact.pii`, and no event carries them', async () => {
    await reset();
    const ticket = aTicket('ext-subject');
    const withSubject = Ticket.fromSnapshot({ ...ticket.toSnapshot(), version: 0, subject: 'Canary subject', originalSubject: 'Canary original', excerpt: 'Canary excerpt' });
    expectOk(await repository.save(withSubject));
    const raw = (await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)) as unknown as { pii: unknown; contact: { pii: unknown } };
    expect(raw.pii).toEqual({ subject: 'Canary subject', originalSubject: 'Canary original', excerpt: 'Canary excerpt', systemContext: null, customFieldTexts: [] });
    const { contact, ...rest } = raw as unknown as { pii: unknown; contact: { pii: unknown; companyId: unknown } };
    expect(JSON.stringify({ ...rest, pii: undefined, contact: { companyId: contact.companyId } })).not.toMatch(/canary/i);
    expect(JSON.stringify(await outbox.find({}).lean())).not.toMatch(/canary/i);
  });

  it('stores a ticket without a subject with `pii.subject` null, never absent, so that clearing it is an update that sticks', async () => {
    await reset();
    const ticket = aTicket();
    expectOk(await repository.save(ticket));
    expect(await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)).toMatchObject({ pii: { subject: null, originalSubject: null, excerpt: 'My invoice is wrong' } });
  });

  it('reads a ticket stored before ADR-0039, which has no `pii`, as one with no subject and no excerpt', async () => {
    await reset();
    const ticket = aTicket();
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticket.id) } as never, { $unset: { pii: '' } });
    expect((await repository.findById(ticket.id)).unwrap().toSnapshot()).toMatchObject({ subject: null, excerpt: '' });
  });

  const group = '00000000-0000-7000-8000-0000000000a5';
  const alias = '00000000-0000-7000-8000-0000000000a6';
  const aGroupedTicket = (): Ticket =>
    expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', 4242)),
          productId: PRODUCT,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'WEB',
          contactId: CONTACT,
          contact: { displayName: CANARY_NAME, email: CANARY_EMAIL, companyId: COMPANY },
          firstMessageId: system().nextId(),
          firstMessageBody: 'My invoice is wrong',
          groupId: group,
          aliasId: alias,
          aliasLabel: 'Facturación',
        },
        system(),
      ),
    );

  // ADR-0116 §8: staging and production hold tickets stored before the fields existed; they read as tickets that did not enter through a group, with no migration.
  it('stores the group and the alias as ids and the label as text, and reads a ticket stored before ADR-0116, which has none of them, as one without them', async () => {
    await reset();
    const ticket = aGroupedTicket();
    expectOk(await repository.save(ticket));
    expect(await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)).toMatchObject({ groupId: new mongo.UUID(group), aliasId: new mongo.UUID(alias), aliasLabel: 'Facturación' });
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticket.id) } as never, { $unset: { groupId: '', aliasId: '', aliasLabel: '' } });
    expect((await repository.findById(ticket.id)).unwrap().toSnapshot()).toMatchObject({ groupId: null, aliasId: null, aliasLabel: null });
  });

  // ADR-0118 §8, §3 and ADR-0021 (Fase 4): the system context and the free text of a TEXT field can identify a person, so they live under `pii` with the subject;
  // the entry of every value keeps its place, id, key, type, fill and trust, and the structured values (options, numbers, dates, checkboxes) stay where the filter reads them.
  const F_NOTES = '00000000-0000-7000-8000-00000000f201';
  const F_PLATFORM = '00000000-0000-7000-8000-00000000f202';
  const F_PAGE_NOTE = '00000000-0000-7000-8000-00000000f203';
  const F_SEATS = '00000000-0000-7000-8000-00000000f204';
  const SYSTEM_CONTEXT = {
    sourcePage: { url: 'https://canary.example.test/obra/canary-person', title: 'Canary page title' },
    browser: 'Canary Browser 1',
    os: 'Canary OS',
    viewport: { width: 1280, height: 800 },
    language: 'es-CL',
    widgetVersion: '9.9.9',
  };
  const VALUES = [
    { fieldId: F_NOTES, key: 'notes', type: 'TEXT', fill: 'MANUAL', value: 'Canary note: call me' },
    { fieldId: F_PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' },
    { fieldId: F_PAGE_NOTE, key: 'pageNote', type: 'TEXT', fill: 'CONTEXT', trust: 'SIGNED', value: 'Canary signed text' },
    { fieldId: F_SEATS, key: 'seats', type: 'NUMBER', fill: 'CONTEXT', trust: 'SIGNED', value: 12 },
  ] as const;
  const aTicketWithContext = (): Ticket =>
    Ticket.fromSnapshot({ ...aTicket().toSnapshot(), version: 0, systemContext: SYSTEM_CONTEXT, customFields: VALUES.map((value) => ({ ...value })) } as never);

  it('keeps the system context and the text of TEXT values under `pii`, each entry in its place, and nothing personal outside of the two `pii`', async () => {
    await reset();
    const ticket = aTicketWithContext();
    expectOk(await repository.save(ticket));
    const raw = (await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)) as unknown as Record<string, unknown> & { pii: Record<string, unknown>; contact: { companyId: unknown } };

    expect(raw.pii).toMatchObject({
      systemContext: SYSTEM_CONTEXT,
      customFieldTexts: [
        { fieldId: new mongo.UUID(F_NOTES), value: 'Canary note: call me' },
        { fieldId: new mongo.UUID(F_PAGE_NOTE), value: 'Canary signed text' },
      ],
    });
    expect(raw['systemContext']).toBeNull();
    expect(raw['customFields']).toEqual([
      { fieldId: new mongo.UUID(F_NOTES), key: 'notes', type: 'TEXT', fill: 'MANUAL' },
      { fieldId: new mongo.UUID(F_PLATFORM), key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' },
      { fieldId: new mongo.UUID(F_PAGE_NOTE), key: 'pageNote', type: 'TEXT', fill: 'CONTEXT', trust: 'SIGNED' },
      { fieldId: new mongo.UUID(F_SEATS), key: 'seats', type: 'NUMBER', fill: 'CONTEXT', trust: 'SIGNED', value: 12 },
    ]);
    expect(JSON.stringify({ ...raw, pii: undefined, contact: { companyId: raw.contact.companyId } })).not.toMatch(/canary|1280|es-CL|9\.9\.9/i);
    expect(JSON.stringify(await outbox.find({}).lean())).not.toMatch(/canary/i);
    expect((await repository.findById(ticket.id)).unwrap().toSnapshot()).toMatchObject({ systemContext: SYSTEM_CONTEXT, customFields: VALUES });
  });

  // ADR-0163 §8: no migration: a value stored without the request reads as one no link may replace, and an older pod that saves the ticket leaves it so.
  it('keeps the request whose link filled a value, as an id in its entry, and reads a value without one', async () => {
    await reset();
    const requestId = '00000000-0000-7000-8000-00000000f301';
    const values = [{ ...VALUES[0], fieldRequestId: requestId }, { ...VALUES[1], fieldRequestId: requestId }, VALUES[3]];
    const ticket = Ticket.fromSnapshot({ ...aTicket().toSnapshot(), version: 0, customFields: values } as never);
    expectOk(await repository.save(ticket));
    const raw = (await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)) as unknown as Record<string, unknown>;
    expect(raw['customFields']).toEqual([
      { fieldId: new mongo.UUID(F_NOTES), key: 'notes', type: 'TEXT', fill: 'MANUAL', fieldRequestId: new mongo.UUID(requestId) },
      { fieldId: new mongo.UUID(F_PLATFORM), key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil', fieldRequestId: new mongo.UUID(requestId) },
      { fieldId: new mongo.UUID(F_SEATS), key: 'seats', type: 'NUMBER', fill: 'CONTEXT', trust: 'SIGNED', value: 12 },
    ]);
    expect((await repository.findById(ticket.id)).unwrap().toSnapshot().customFields).toEqual(values);
  });

  // Documents of the layout before 2026-11-21-001 (not migrated yet, or written by an older pod during a rolling deploy) keep both outside `pii`: they read the same.
  it('reads the system context and a TEXT value of a document of the earlier layout, outside `pii`', async () => {
    await reset();
    const ticket = aTicketWithContext();
    expectOk(await repository.save(ticket));
    const legacy = VALUES.map((value) => ({ ...value, fieldId: new mongo.UUID(value.fieldId) }));
    // An older pod writes `pii` without the two keys and both outside it.
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticket.id) } as never, {
      $set: { systemContext: SYSTEM_CONTEXT, customFields: legacy, pii: { subject: null, originalSubject: null, excerpt: 'My invoice is wrong' } },
    });

    expect((await repository.findById(ticket.id)).unwrap().toSnapshot()).toMatchObject({ systemContext: SYSTEM_CONTEXT, customFields: VALUES });
  });

  it('stores a ticket without a system context or TEXT values with `pii.systemContext` null and no texts, so clearing them is an update that sticks', async () => {
    await reset();
    const ticket = aTicket();
    expectOk(await repository.save(ticket));
    expect(await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)).toMatchObject({ systemContext: null, pii: { systemContext: null, customFieldTexts: [] } });
  });

  // ADR-0118 §14: staging holds tickets stored before the system context; they read as tickets without one, with no migration.
  it('reads a ticket stored before ADR-0118, which has no system context, as one without it', async () => {
    await reset();
    const ticket = aGroupedTicket();
    expectOk(await repository.save(ticket));
    expect(await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)).toMatchObject({ systemContext: null });
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticket.id) } as never, { $unset: { systemContext: '' } });
    expect((await repository.findById(ticket.id)).unwrap().systemContext).toBeNull();
  });

  // ADR-0118 §14: the tickets stored before custom fields have none; they read as tickets without values, with no migration.
  it('reads a ticket stored before custom fields, which has no customFields, as one without values', async () => {
    await reset();
    const ticket = aGroupedTicket();
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticket.id) } as never, { $unset: { customFields: '' } });
    expect((await repository.findById(ticket.id)).unwrap().customFields).toEqual([]);
  });

  // ADR-0118 phase 3 stamps `type`, `fill` and `trust` on each value with no migration: a value stored before has none of them. Phase 2 took MANUAL fields only, so
  // it reads as MANUAL; its type stays absent (the catalog knows it, the value cannot tell a TEXT from a DATE) and it has no trust (it was never CONTEXT).
  it('reads a custom field value stored before phase 3 as MANUAL, without a type or a trust', async () => {
    await reset();
    const ticket = aGroupedTicket();
    expectOk(await repository.save(ticket));
    const legacy = [
      { fieldId: new mongo.UUID('00000000-0000-7000-8000-00000000f101'), key: 'project', value: 'Las Condes' },
      { fieldId: new mongo.UUID('00000000-0000-7000-8000-00000000f102'), key: 'platform', value: 'app', label: 'App móvil' },
    ];
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticket.id) } as never, { $set: { customFields: legacy } });
    expect((await repository.findById(ticket.id)).unwrap().customFields).toEqual([
      { fieldId: '00000000-0000-7000-8000-00000000f101', key: 'project', fill: 'MANUAL', value: 'Las Condes' },
      { fieldId: '00000000-0000-7000-8000-00000000f102', key: 'platform', fill: 'MANUAL', value: 'app', label: 'App móvil' },
    ]);
  });

  // ADR-0116 §8 stores the three together or none of them: a ticket with only some is storage we did not write (a manual edit), a
  // fault that names the ticket, never a ticket that quietly lost the group that bounds its moves and splits.
  it.each(['groupId', 'aliasId', 'aliasLabel'])('refuses to load a ticket that stores its entry without %s', async (field) => {
    await reset();
    const ticket = aGroupedTicket();
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticket.id) } as never, { $unset: { [field]: '' } });
    await expect(repository.findById(ticket.id)).rejects.toThrow(/entry that is not one of the model's/);
  });

  it('stores the tags of a ticket as ids, and reads a ticket stored before ADR-0091, which has no tags, as one without tags', async () => {
    await reset();
    const ticket = aTicket();
    const tag = '00000000-0000-7000-8000-00000000a0a1';
    expectOk(ticket.changeTags({ add: [tag], remove: [] }, system()));
    expectOk(await repository.save(ticket));
    expect(await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)).toMatchObject({ tagIds: [new mongo.UUID(tag)] });
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticket.id) } as never, { $unset: { tagIds: '' } });
    expect((await repository.findById(ticket.id)).unwrap().toSnapshot().tagIds).toEqual([]);
  });

  // ADR-0091 §4: `companyTagIds` is a read field outside the aggregate. A save is a `$set` of the aggregate's fields, so it neither writes nor clears it, whatever the change.
  it('never writes the read field of the company tags: a save of the ticket after it was set keeps it, and a new ticket has none', async () => {
    await reset();
    const ticket = aTicket();
    expectOk(await repository.save(ticket));
    const raw = async () => tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never);
    expect(await raw()).not.toHaveProperty('companyTagIds');
    const companyTag = new mongo.UUID('00000000-0000-7000-8000-00000000a0b1');
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticket.id) } as never, { $set: { companyTagIds: [companyTag], companyTagsRevision: 1 } });
    const loaded = (await repository.findById(ticket.id)).unwrap();
    expectOk(loaded.changePriority('URGENT', StatusCategory.NEW, system()));
    expectOk(loaded.changeTags({ add: ['00000000-0000-7000-8000-00000000a0a1'], remove: [] }, system()));
    expectOk(await repository.save(loaded));
    expect(await raw()).toMatchObject({ priority: 'URGENT', companyTagIds: [companyTag], companyTagsRevision: 1 });
  });

  // A ticket stored before ADR-0039 reads as excerpt '' and is written back with it by any later change: '' is a valid excerpt, an absent one is not.
  it('saves a later change to a ticket stored before ADR-0039: the empty excerpt it reads as is written back', async () => {
    await reset();
    const ticket = aTicket();
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticket.id) } as never, { $unset: { pii: '' } });
    const legacy = (await repository.findById(ticket.id)).unwrap();
    expectOk(legacy.changeSubject('Cobro doble', StatusCategory.NEW, system()));
    expectOk(await repository.save(legacy));
    expect(await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)).toMatchObject({ pii: { subject: 'Cobro doble', excerpt: '' } });
  });

  it('refuses to write a ticket document without an excerpt, whereas the empty one is valid', async () => {
    const ticket = aTicket();
    expectOk(await repository.save(ticket));
    const raw = (await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)) as unknown as TicketDoc;
    expect(new tickets({ ...raw, pii: { subject: null, excerpt: '' } }).validateSync()).toBeUndefined();
    expect(new tickets({ ...raw, pii: { subject: null } }).validateSync()?.errors['pii.excerpt']).toBeDefined();
  });

  // A5, A7: the list sorts by `priorityRank`, which is derived from the priority on every save, so no write path can leave them apart.
  it('keeps priorityRank in step with the priority on every save', async () => {
    await reset();
    const ticket = aTicket();
    expectOk(await repository.save(ticket));
    const raw = async () => tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never);
    expect(await raw()).toMatchObject({ priority: 'NORMAL', priorityRank: 2 });
    for (const [priority, rank] of [['URGENT', 0], ['LOW', 3], ['HIGH', 1], ['NORMAL', 2]] as const) {
      const loaded = (await repository.findById(ticket.id)).unwrap();
      expectOk(loaded.changePriority(priority, StatusCategory.NEW, system()));
      expectOk(await repository.save(loaded));
      expect(await raw()).toMatchObject({ priority, priorityRank: rank });
    }
  });

  it('stores the category of the status next to its id, as text', async () => {
    await reset();
    const ticket = aTicket();
    expectOk(await repository.save(ticket));
    expect(await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)).toMatchObject({ state: 'PRODUCT', statusCategory: 'NEW' });
  });

  // A product ticket without the category of its status is storage we did not write (a ticket of before the category was kept, or a
  // manual edit): a fault that names the ticket's state, never a ticket that is quietly in no category.
  it.each([['missing', null], ['outside the fixed set', 'DONE']])('refuses to load a product ticket whose stored category is %s', async (_, statusCategory) => {
    await reset();
    const ticket = aTicket();
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticket.id) } as never, { $set: { statusCategory } });
    await expect(repository.findById(ticket.id)).rejects.toThrow(/not one of the model's/);
  });

  it('keeps what a restore needs of a discarded ticket in one subdocument, and the status of a ticket that is not in a workflow as null', async () => {
    await reset();
    const ticket = aTicket();
    expectOk(await repository.save(ticket));
    const discarded = (await repository.findById(ticket.id)).unwrap();
    expectOk(discarded.discard('SPAM', system()));
    expectOk(await repository.save(discarded));
    const raw = (await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)) as unknown as Record<string, unknown>;
    expect(raw).toMatchObject({ state: 'DISCARDED', statusId: null, statusCategory: null, workflowVersion: null, discard: { reason: 'SPAM', discardedAt: expect.any(Date), previous: { statusCategory: 'NEW', workflowVersion: 1 } } });
    expect((raw['discard'] as { previous: { statusId: unknown } }).previous.statusId).toBeInstanceOf(mongo.Binary);
    const restored = (await repository.findById(ticket.id)).unwrap();
    expectOk(restored.restore({ statusId: STATUS, statusCategory: 'NEW', workflowVersion: 1 }, system()));
    expectOk(await repository.save(restored));
    expect(await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)).toMatchObject({ state: 'PRODUCT', discard: null, statusCategory: 'NEW' }); // restoring clears it
  });

  it('refuses to load a DISCARDED ticket without the data of its discard: storage we did not write is a fault, never a ticket that cannot be restored', async () => {
    await reset();
    const ticket = aTicket();
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: new mongo.UUID(ticket.id) } as never, { $set: { state: 'DISCARDED', discard: null } });
    await expect(repository.findById(ticket.id)).rejects.toThrow(/not one of the model's/);
  });

  it('stores every id as a BSON UUID (binary subtype 4), never as text', async () => {
    await reset();
    const ticket = aTicket();
    expectOk(await repository.save(ticket));
    const raw = (await tickets.collection.findOne({ _id: new mongo.UUID(ticket.id) } as never)) as unknown as Record<string, unknown>;
    for (const field of ['_id', 'productId', 'ownerTeamId', 'statusId', 'contactId']) {
      expect(raw[field], field).toBeInstanceOf(mongo.Binary);
      expect((raw[field] as InstanceType<typeof mongo.Binary>).sub_type, field).toBe(mongo.Binary.SUBTYPE_UUID);
    }
  });

  it('has a number and a key for idempotent intake unique per tenant, and an index by owner team', async () => {
    const indexes = await tickets.collection.indexes();
    const unique = indexes.filter((i) => i.unique === true && i.name !== '_id_');
    expect(unique.find((i) => 'number' in (i.key as object))).toMatchObject({ key: { tenantId: 1, number: 1 } }); // ADR-0030 §5
    expect(unique.find((i) => 'externalId' in (i.key as object))).toMatchObject({ key: { tenantId: 1, productId: 1, source: 1, externalId: 1 }, partialFilterExpression: { externalId: { $type: 'string' } } });
    // ADR-0035: one follow-up per ticket and one split per message, each a PARTIAL unique index on its own kind of origin (a ticket without one is in neither).
    expect(unique.find((i) => JSON.stringify(i.key) === JSON.stringify({ tenantId: 1, 'origin.kind': 1, 'origin.ticketId': 1 }))).toMatchObject({ partialFilterExpression: { 'origin.kind': 'FOLLOW_UP' } });
    expect(unique.find((i) => JSON.stringify(i.key) === JSON.stringify({ tenantId: 1, 'origin.kind': 1, 'origin.ticketId': 1, 'origin.messageId': 1 }))).toMatchObject({ partialFilterExpression: { 'origin.kind': 'SPLIT' } });
    // ADR-0095 §9: at most one ticket per MOVE origin, on a set of fields of its own so its refusal is never read as the follow-up's.
    expect(unique.find((i) => JSON.stringify(i.key) === JSON.stringify({ tenantId: 1, 'origin.ticketId': 1 }))).toMatchObject({ partialFilterExpression: { 'origin.kind': 'MOVE' } });
    expect(unique).toHaveLength(5);
    expect(indexes.find((i) => JSON.stringify(i.key) === JSON.stringify({ tenantId: 1, ownerTeamId: 1, createdAt: -1, _id: -1 }))).toBeDefined(); // ADR-0025: "los índices de tickets por equipo usan ownerTeamId"
  });

  // The lookups of the chain of follow-ups and of a split go through the unique index that serves them, never a scan of the collection.
  it('looks the follow-up of a ticket, and the split of a message, up through their unique indexes, never a scan', async () => {
    await reset();
    const [from, message] = ['00000000-0000-7000-8000-0000000000a1', '00000000-0000-7000-8000-0000000000d1'];
    for (const filter of [followUpFilter(from), splitFilter(from, message)]) {
      const plan = JSON.stringify(await tickets.find({ ...filter, tenantId: toBinary(TEST_TENANT_ID) }).explain('queryPlanner')); // what the chokepoint sends
      expect(plan).toContain('IXSCAN');
      expect(plan).not.toContain('COLLSCAN');
    }
  });

  // The follow-up of a CLOSED ticket is opened by a customer message, and two messages can arrive at once; a split can be asked twice at once. No
  // read-then-write check can stop that: only the unique index does, and the loser comes back as the specific error with nothing left behind.
  it.each([
    ['follow-ups of the same ticket', 'FOLLOW_UP' as const, () => ({ kind: 'FOLLOW_UP' as const, ticketId: '00000000-0000-7000-8000-0000000000a1' })],
    ['splits of the same message', 'SPLIT' as const, () => ({ kind: 'SPLIT' as const, ticketId: '00000000-0000-7000-8000-0000000000a1', messageId: '00000000-0000-7000-8000-0000000000d1' })],
    ['moves of the same ticket (ADR-0095 §9)', 'MOVE' as const, () => ({ kind: 'MOVE' as const, ticketId: '00000000-0000-7000-8000-0000000000a1' })],
  ])('lets exactly one of two concurrent %s succeed, and leaves one ticket and its event', async (_, reason, origin) => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const results = await Promise.all([repository.save(aTicketFrom(origin())), repository.save(aTicketFrom(origin()))]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expect(expectErr(results.find((r) => r.isErr()) as never, TicketAlreadyExistsError).reason).toBe(reason);
      expect(await tickets.countDocuments({})).toBe(1);
      expect(await outbox.countDocuments({})).toBe(1);
    }
  });

  it('loads a ticket stored before ADR-0035, with no origin field at all, as a ticket without an origin', async () => {
    await reset();
    const ticket = aTicket('ext-legacy');
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $unset: { origin: '' } });
    expect((await repository.findById(ticket.id)).unwrap().toSnapshot().origin).toBeNull();
  });

  it('loads a ticket stored before ADR-0058, with no clocks field at all, as a ticket without clocks', async () => {
    await reset();
    const ticket = aTicket('ext-before-sla');
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $unset: { sla: '' } });
    expect((await repository.findById(ticket.id)).unwrap().slaClocks).toBeNull();
  });

  it('loads a ticket stored before ADR-0135, whose clocks have no suspension of the first response, with the first response counting', async () => {
    await reset();
    const ticket = aTicket('ext-before-0135');
    ticket.startSlaClocks(
      { policyId: null, calendar: BusinessCalendar.defaultIn('UTC').unwrap(), pauseOnHold: false, measureFirstResponse: true, targets: { URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 }, HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 }, NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 }, LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 } } },
      system(),
    );
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $unset: { 'sla.firstResponseSuspended': '' } });
    const loaded = (await repository.findById(ticket.id)).unwrap().slaClocks;
    expect(loaded?.firstResponseSuspended).toBe(false);
    expect(loaded?.firstResponse).toEqual(ticket.slaClocks?.firstResponse);
  });

  // ADR-0135 §6: a ticket stored before it has no `sla.firstResponseSuspended`: it is NOT pending when the product measures the first response, is pending
  // when it stops measuring it (never one with no first-response clock), and following the switch back on leaves its document as it was.
  it('treats a ticket stored before ADR-0135 as counting its first response: pending only when the product stops measuring it, and nothing to change when it measures it', async () => {
    await reset();
    const terms = (measureFirstResponse: boolean) => ({ policyId: null, calendar: BusinessCalendar.defaultIn('UTC').unwrap(), pauseOnHold: false, measureFirstResponse, targets: { URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 }, HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 }, NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 }, LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 } } });
    const counting = aTicket('ext-0135-counting');
    counting.startSlaClocks(terms(true), system());
    const noClock = aTicket('ext-0135-no-clock');
    noClock.startSlaClocks(terms(false), system());
    expectOk(await repository.save(counting));
    expectOk(await repository.save(noClock));
    for (const ticket of [counting, noClock]) await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $unset: { 'sla.firstResponseSuspended': '' } });
    expect(await repository.findIdsWithFirstResponseSwitchPending(PRODUCT, true, 10)).toEqual([]);
    expect(await repository.findIdsWithFirstResponseSwitchPending(PRODUCT, false, 10)).toEqual([counting.id]);
    const before = await tickets.collection.findOne({ _id: toBinary(counting.id) });
    const loaded = (await repository.findById(counting.id)).unwrap();
    expect(loaded.followFirstResponseSwitch(true)).toBe(false); // nothing to change, so the walk saves nothing and the document stays as it was
    expect(await tickets.collection.findOne({ _id: toBinary(counting.id) })).toEqual(before);
  });

  it('loads a ticket stored before P18, with no instant of its last change of status, as changed when it was created', async () => {
    await reset();
    const ticket = aTicket('ext-before-p18');
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $unset: { statusChangedAt: '' } });
    expect((await repository.findById(ticket.id)).unwrap().toSnapshot().statusChangedAt).toEqual(ticket.toSnapshot().createdAt);
  });

  it('loads a ticket stored before ADR-0072, with no start of the retention of its attachments, as one without a start', async () => {
    await reset();
    const ticket = aTicket('ext-before-retention');
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $unset: { retentionStartsAt: '' } });
    expect((await repository.findById(ticket.id)).unwrap().toSnapshot().retentionStartsAt).toBeNull();
  });

  it('loads a ticket stored before ADR-0107 §15, with no solved date, as one without it, and stores null, never absent, while there is none', async () => {
    await reset();
    const ticket = aTicket('ext-before-solved-at');
    expectOk(await repository.save(ticket));
    expect(await tickets.collection.findOne({ _id: toBinary(ticket.id) })).toHaveProperty('solvedAt', null);
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $unset: { solvedAt: '' } });
    expect((await repository.findById(ticket.id)).unwrap().toSnapshot().solvedAt).toBeNull();
  });

  it('stores the start of the retention as a date, null and never absent while there is none (an update must clear it)', async () => {
    await reset();
    const ticket = aTicket('ext-retention');
    expectOk(await repository.save(ticket));
    expect((await tickets.collection.findOne({ _id: toBinary(ticket.id) }))?.retentionStartsAt).toBeNull();
    const loaded = (await repository.findById(ticket.id)).unwrap();
    const solvedAt = new Date('2026-07-01T10:00:00.000Z');
    expectOk(loaded.transitionTo({ statusId: '00000000-0000-7000-8000-0000000000c2', statusCategory: StatusCategory.SOLVED }, { ...system(), now: solvedAt }));
    expectOk(await repository.save(loaded));
    expect((await tickets.collection.findOne({ _id: toBinary(ticket.id) }))?.retentionStartsAt).toEqual(solvedAt);
  });

  // ADR-0072 §7: the expiry task of each organization reads the tickets whose retention started before an instant: a range after the tenant. PARTIAL: only
  // tickets whose retention runs are in it.
  it('has an index by tenant and start of the retention, partial on the tickets that have one', async () => {
    const indexes = await tickets.collection.indexes();
    expect(indexes.find((i) => JSON.stringify(i.key) === JSON.stringify({ tenantId: 1, retentionStartsAt: 1, _id: 1 }))).toMatchObject({ partialFilterExpression: { retentionStartsAt: { $type: 'date' } } });
  });

  it('names the frozen tickets reading only the index of them (ADR-0191 §5)', async () => {
    await reset();
    const saved = [aTicket('ext-f1'), aTicket('ext-f2'), aTicket('ext-f3')];
    for (const ticket of saved) expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: toBinary(saved[1]!.id) }, { $set: { frozenAt: new Date('2027-01-09T12:00:00.000Z') } });
    expect(await repository.findFrozenIds()).toEqual([saved[1]!.id]);
    expect(await documentsRead(db, 'tickets', () => repository.findFrozenIds())).toBeLessThanOrEqual(1);
  });

  it('treats an origin of a kind that is not the model\'s as storage it did not write: a fault, never an outcome', async () => {
    await reset();
    const ticket = aTicket('ext-odd');
    expectOk(await repository.save(ticket));
    await tickets.collection.updateOne({ _id: toBinary(ticket.id) }, { $set: { origin: { kind: 'DUPLICATE', ticketId: toBinary(ticket.id), messageId: null } } });
    await expect(repository.findById(ticket.id)).rejects.toThrow(/origin that is not one of the model/);
  });

  it('looks a ticket up by its key through the unique index, never a scan', async () => {
    await reset();
    expectOk(await repository.save(aTicket('ext-plan')));
    const plan = await tickets.find({ ...externalIdFilter({ productId: PRODUCT, source: 'API', externalId: 'ext-plan' }), tenantId: toBinary(TEST_TENANT_ID) }).explain('queryPlanner'); // what the chokepoint sends
    expect(JSON.stringify(plan)).toContain('IXSCAN');
    expect(JSON.stringify(plan)).not.toContain('COLLSCAN');
  });

  // ADR-0065 §3: the walk over a deactivated agent's tickets reads them through the index of the personal inbox, in its order, examining only theirs.
  it('pages the tickets assigned to an agent through the tenant and assignee index, in its order, examining only that agent\'s tickets', async () => {
    await reset();
    const AGENT = '00000000-0000-7000-8000-0000000000e1';
    const OTHER = '00000000-0000-7000-8000-0000000000e2';
    for (let index = 0; index < 30; index += 1) {
      const ticket = aTicket();
      expectOk(ticket.assign(index < 5 ? AGENT : OTHER, StatusCategory.NEW, system()));
      expectOk(await repository.save(ticket));
    }
    const first = await repository.findPositionsAssignedTo(AGENT, 3);
    expect(first).toHaveLength(3);
    for (const after of [undefined, first.at(-1)]) {
      const explained = (await tickets.collection
        .find({ ...assignedToFilter(AGENT, after), tenantId: toBinary(TEST_TENANT_ID) }, { projection: { _id: 1, createdAt: 1 }, sort: ASSIGNED_TO_SORT, limit: 3 })
        .explain('executionStats')) as { queryPlanner: { winningPlan: unknown }; executionStats: { totalDocsExamined: number; nReturned: number } };
      const winning = JSON.stringify(explained.queryPlanner.winningPlan);
      expect(winning).toContain('"indexName":"tenantId_1_assigneeId_1_createdAt_-1__id_-1"');
      expect(winning).not.toContain('COLLSCAN');
      expect(winning).not.toContain('"stage":"SORT"'); // read in the order of the index, never sorted in memory
      expect(explained.executionStats.nReturned).toBeGreaterThan(0);
      expect(explained.executionStats.totalDocsExamined).toBeLessThanOrEqual(5); // the agent's tickets at most, none of the 25 others
    }
  });

  // Two requests that both found the key free and both open a ticket (a client that retries on a timeout): no read-then-write
  // check can stop that, only the unique index does, and the loser must come back as the specific error with nothing left behind.
  it('lets exactly one of two concurrent openings with the same key succeed, and leaves one ticket and its event', async () => {
    for (let round = 0; round < 5; round += 1) {
      await reset();
      const results = await Promise.all([repository.save(aTicket('ext-race')), repository.save(aTicket('ext-race'))]);
      expect(results.filter((r) => r.isOk())).toHaveLength(1);
      expect(expectErr(results.find((r) => r.isErr()) as (typeof results)[number], TicketAlreadyExistsError).reason).toBe('EXTERNAL_ID');
      expect(await tickets.countDocuments({})).toBe(1);
      expect(await outbox.countDocuments({})).toBe(1); // ticket-opened, of the winner only
    }
  });

  // The number comes from a counter that never hands out the same value twice: a clash would be a bug of the counter, not a business
  // outcome, so the repository does not turn it into an `Err` that a caller could retry.
  it('treats a repeated ticket number as a fault, not as an outcome', async () => {
    await reset();
    expectOk(await repository.save(aTicket(undefined, 7)));
    await expect(repository.save(aTicket(undefined, 7))).rejects.toMatchObject({ code: 11000 });
  });
});
