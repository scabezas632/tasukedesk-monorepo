import { ticketingEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { InMemoryCustomFieldCatalogRepository } from '../../../../../test/in-memory/in-memory-custom-field-catalog.repository.js';
import { InMemoryCustomFieldUnificationAutomations } from '../../../../../test/in-memory/in-memory-custom-field-unification-stores.js';
import { InMemoryCustomFieldUnificationRepository } from '../../../../../test/in-memory/in-memory-custom-field-unification.repository.js';
import { InMemoryOrganizationCustomFieldCatalogRepository } from '../../../../../test/in-memory/in-memory-organization-custom-field-catalog.repository.js';
import { InMemoryTopicTreeRepository } from '../../../../../test/in-memory/in-memory-topic-tree.repository.js';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { expectOk } from '../../../../../test/support/result.js';
import { contextOfCurrentTenant, inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { RunCustomFieldUnification } from '../../../../products/application/custom-field-unification-run.js';
import { CustomFieldCatalog } from '../../../../products/domain/custom-field-catalog.js';
import { CustomFieldUnification } from '../../../../products/domain/custom-field-unification.js';
import { OrganizationCustomFieldCatalog } from '../../../../products/domain/organization-custom-field-catalog.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import { DomainError } from '../../../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../../../shared/kernel/result.js';
import { Ticket } from '../../../domain/ticket.js';
import type { TicketCustomFieldValue } from '../../../domain/ticket-custom-fields.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { Attachment, AttachmentLimits, AttachmentState, ScanStatus } from '../../../domain/attachment.js';
import { AttachmentSchema } from '../attachment.schema.js';
import type { AttachmentDoc } from '../attachment.schema.js';
import { MongoAttachmentRepository } from '../mongo-attachment.repository.js';
import { CustomFieldMergeSchema } from '../custom-field-merge.schema.js';
import type { CustomFieldMergeDoc } from '../custom-field-merge.schema.js';
import { MongoCustomFieldUnificationTickets } from '../mongo-custom-field-unification-tickets.js';
import { MongoTicketRepository } from '../mongo-ticket.repository.js';
import { TicketSchema } from '../ticket.schema.js';
import type { TicketDoc } from '../ticket.schema.js';
import { CONTACT, PRODUCT, STATUS, TEAM } from './ticket.repository.contract.js';

const LOCAL_PLAN = '00000000-0000-7000-8000-00000000a001';
const LOCAL_NOTES = '00000000-0000-7000-8000-00000000a002';
const ORG_PLAN = '00000000-0000-7000-8000-00000000f001';
const ORG_NOTES = '00000000-0000-7000-8000-00000000f002';
const OTHER = '00000000-0000-7000-8000-00000000a003';
const CANARY_TEXT = 'Canary unification text';

class StopHere extends DomainError {
  readonly code = 'STOP_HERE';
}

const plan = (value: string, label = 'Pro'): TicketCustomFieldValue => ({ fieldId: LOCAL_PLAN, key: 'plan', type: 'SELECT', fill: 'MANUAL', value, label });
const notes: TicketCustomFieldValue = { fieldId: LOCAL_NOTES, key: 'notes', type: 'TEXT', fill: 'MANUAL', value: CANARY_TEXT };
const other: TicketCustomFieldValue = { fieldId: OTHER, key: 'seats', type: 'NUMBER', fill: 'MANUAL', value: 3 };

describe('MongoCustomFieldUnificationTickets (ADR-0120 §5 «Unificar»)', () => {
  let db: TestDatabase;
  let tickets: Model<TicketDoc>;
  let outbox: Model<OutboxDoc>;
  let merges: Model<CustomFieldMergeDoc>;
  let attachmentDocs: Model<AttachmentDoc>;
  let files: MongoAttachmentRepository;
  let repository: MongoTicketRepository;
  let unmerged: MongoTicketRepository;
  let runner: MongoTransactionRunner;
  let store: MongoCustomFieldUnificationTickets;
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const system = () => contextOfCurrentTenant(contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } }));
  let sequence = 1;

  beforeAll(async () => {
    db = await openTestDatabase();
    tickets = db.connection.model<TicketDoc>('Ticket', TicketSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    merges = db.connection.model<CustomFieldMergeDoc>('CustomFieldMerge', CustomFieldMergeSchema);
    attachmentDocs = db.connection.model<AttachmentDoc>('Attachment', AttachmentSchema);
    await Promise.all([tickets.init(), outbox.init(), merges.init(), attachmentDocs.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(ticketingEventSchemas)) schemas.register(type, schema);
    runner = new MongoTransactionRunner(db.connection);
    const writer = new AggregateWriter(runner, outbox, new OutboxMapper(schemas));
    repository = new MongoTicketRepository(scoped(tickets), writer, scoped(merges));
    unmerged = new MongoTicketRepository(scoped(tickets), writer); // a save that read the merges before the switch committed
    store = new MongoCustomFieldUnificationTickets(scoped(tickets), scoped(merges), scoped(attachmentDocs));
    files = new MongoAttachmentRepository(scoped(attachmentDocs));
  });
  afterAll(async () => {
    await db.close();
  });
  beforeEach(async () => {
    await Promise.all([tickets.deleteMany({}), outbox.deleteMany({}), merges.deleteMany({}), attachmentDocs.deleteMany({})]);
  });

  const aTicketWith = async (values: readonly TicketCustomFieldValue[], productId: string = PRODUCT): Promise<string> => {
    sequence += 1;
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId,
          ownerTeamId: TEAM,
          statusId: STATUS,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Persona', email: 'persona@example.test', companyId: null },
          firstMessageId: system().nextId(),
          firstMessageBody: 'Hola',
        },
        system(),
      ),
    );
    const ticket = Ticket.fromSnapshot({ ...opened.toSnapshot(), version: 0, customFields: values.map((v) => ({ ...v })) });
    expectOk(await unmerged.save(ticket));
    return ticket.id;
  };
  const valuesOf = async (id: string): Promise<readonly TicketCustomFieldValue[]> => (await repository.findById(id)).unwrap().toSnapshot().customFields;
  const RENAME = { from: LOCAL_PLAN, to: ORG_PLAN, key: 'Plan' };

  it('rewrites the entry of a value to the organization field and its key, keeping the value, its label and the other values', async () => {
    const id = await aTicketWith([other, plan('pro')]);
    expect(await store.rewriteBatch(RENAME, 10)).toBe(1);
    expect(await valuesOf(id)).toEqual([other, { ...plan('pro'), fieldId: ORG_PLAN, key: 'Plan' }]);
  });

  it('rewrites a TEXT value under `pii` together with its entry, so the ticket still reads', async () => {
    const id = await aTicketWith([notes]);
    expect(await store.rewriteBatch({ from: LOCAL_NOTES, to: ORG_NOTES, key: 'notes' }, 10)).toBe(1);
    expect(await valuesOf(id)).toEqual([{ ...notes, fieldId: ORG_NOTES }]);
    expect(await tickets.collection.countDocuments({ 'pii.customFieldTexts.fieldId': toBinary(LOCAL_NOTES) })).toBe(0);
    expect(await tickets.collection.countDocuments({ 'pii.customFieldTexts.fieldId': toBinary(ORG_NOTES) })).toBe(1);
  });

  it('keeps the organization field\'s value of a ticket that already holds it and drops the old entry: one value per field, and none holds the old id', async () => {
    const orgValue = { ...plan('basic', 'Básico'), fieldId: ORG_PLAN, key: 'Plan' };
    const id = await aTicketWith([plan('pro'), other, orgValue]);
    const moved = await aTicketWith([plan('pro')]);
    expect(await store.rewriteBatch(RENAME, 10)).toBe(2);
    expect(await valuesOf(id)).toEqual([other, orgValue]);
    expect(await valuesOf(moved)).toEqual([{ ...plan('pro'), fieldId: ORG_PLAN, key: 'Plan' }]);
    expect(await store.countHolding(LOCAL_PLAN)).toBe(0);
    expect(await store.rewriteBatch(RENAME, 10)).toBe(0);
  });

  it('drops the old TEXT entry and its text under `pii` when the ticket already holds the organization field, keeping the organization field\'s text', async () => {
    const orgNotes = { ...notes, fieldId: ORG_NOTES, value: 'Organization text' };
    const id = await aTicketWith([notes, orgNotes]);
    expect(await store.rewriteBatch({ from: LOCAL_NOTES, to: ORG_NOTES, key: 'notes' }, 10)).toBe(1);
    expect(await valuesOf(id)).toEqual([orgNotes]);
    expect(await tickets.collection.countDocuments({ 'pii.customFieldTexts.fieldId': toBinary(LOCAL_NOTES) })).toBe(0);
    const stored = await tickets.collection.findOne({ _id: toBinary(id) } as never);
    expect(stored?.pii?.customFieldTexts).toHaveLength(1);
  });

  it('gives a ticket back to the product\'s field keeping the product field\'s value when it already holds one (a failed unification): never two values of one field', async () => {
    const orgValue = { ...plan('pro'), fieldId: ORG_PLAN, key: 'Plan' };
    const id = await aTicketWith([orgValue, plan('basic', 'Básico')]);
    const back = { from: ORG_PLAN, to: LOCAL_PLAN, key: 'plan' };
    expect(await store.rewriteProductBatch(PRODUCT, back, 10)).toBe(1);
    expect(await valuesOf(id)).toEqual([plan('basic', 'Básico')]);
    expect(await store.countHoldingIn(PRODUCT, ORG_PLAN)).toBe(0);
    expect(await store.rewriteProductBatch(PRODUCT, back, 10)).toBe(0);
  });

  it('works in batches and is idempotent: a second pass over rewritten tickets rewrites none', async () => {
    const ids = await Promise.all([1, 2, 3, 4, 5].map(() => aTicketWith([plan('basic', 'Básico')])));
    expect(await store.rewriteBatch(RENAME, 2)).toBe(2);
    expect(await store.countHolding(LOCAL_PLAN)).toBe(3);
    expect(await store.rewriteBatch(RENAME, 2)).toBe(2);
    expect(await store.rewriteBatch(RENAME, 2)).toBe(1);
    expect(await store.rewriteBatch(RENAME, 2)).toBe(0);
    for (const id of ids) expect((await valuesOf(id))[0]).toMatchObject({ fieldId: ORG_PLAN, key: 'Plan', value: 'basic', label: 'Básico' });
  });

  it('rolls a batch back whole when its unit of work fails, and the next run takes it again (resumable)', async () => {
    const id = await aTicketWith([notes, plan('pro')]);
    const failed = await runner.run(async () => {
      await store.rewriteBatch({ from: LOCAL_NOTES, to: ORG_NOTES, key: 'notes' }, 10);
      return Err(new StopHere('interrupted'));
    });
    expect(failed.isErr()).toBe(true);
    expect(await valuesOf(id)).toEqual([notes, plan('pro')]);
    expect(expectOk(await runner.run(async () => Ok(await store.rewriteBatch({ from: LOCAL_NOTES, to: ORG_NOTES, key: 'notes' }, 10))))).toBe(1);
    expect(await valuesOf(id)).toEqual([{ ...notes, fieldId: ORG_NOTES }, plan('pro')]);
  });

  it('takes a ticket written again with the old id after a pass in the next pass', async () => {
    const id = await aTicketWith([plan('pro')]);
    const stale = (await repository.findById(id)).unwrap();
    expect(await store.rewriteBatch(RENAME, 10)).toBe(1);
    // An agent's save that loaded the ticket before the pass writes the old id back (the rewrite does not bump the version, so it succeeds).
    const edited = Ticket.fromSnapshot({ ...stale.toSnapshot(), customFields: [plan('basic', 'Básico')] });
    expectOk(await unmerged.save(edited));
    expect(await store.countHolding(LOCAL_PLAN)).toBe(1);
    expect(await store.rewriteBatch(RENAME, 10)).toBe(1);
    expect(await valuesOf(id)).toEqual([{ ...plan('basic', 'Básico'), fieldId: ORG_PLAN, key: 'Plan' }]);
  });

  it('checks the values through the tenant-scoped collection inside the unit of work, reading at most one ticket id and never a value', async () => {
    await aTicketWith([notes, plan('pro')]);
    const scopedTickets = scoped(tickets);
    const findOne = vi.spyOn(scopedTickets, 'findOne');
    const driverCount = vi.spyOn(scopedTickets.driver, 'countDocuments');
    expect(await new MongoCustomFieldUnificationTickets(scopedTickets, scoped(merges)).holdsValueOutside(LOCAL_PLAN, 'SELECT', ['basic'])).toBe(true);
    expect(driverCount).not.toHaveBeenCalled();
    expect(findOne).toHaveBeenCalledTimes(1);
    expect(findOne.mock.calls[0]?.[1]).toMatchObject({ projection: { _id: 1 } });
    expect(JSON.stringify(await findOne.mock.results[0]?.value)).not.toContain(CANARY_TEXT);
  });

  it('stores a stale save after the switch under the organization field and its key, keeping the edit and its label (a save that loaded the ticket before the pass)', async () => {
    const id = await aTicketWith([other, plan('pro')]);
    const stale = (await repository.findById(id)).unwrap();
    expect(await store.rewriteBatch(RENAME, 10)).toBe(1);
    await store.recordMerge(RENAME);
    await store.recordMerge(RENAME); // idempotent
    expectOk(await repository.save(Ticket.fromSnapshot({ ...stale.toSnapshot(), customFields: [other, plan('basic', 'Básico')] })));
    expect(await valuesOf(id)).toEqual([other, { ...plan('basic', 'Básico'), fieldId: ORG_PLAN, key: 'Plan' }]);
    expect(await store.countHolding(LOCAL_PLAN)).toBe(0);
  });

  it('stores the text of a stale TEXT value under `pii` with the organization field too, so the ticket still reads', async () => {
    const id = await aTicketWith([notes]);
    const stale = (await repository.findById(id)).unwrap();
    const rewrite = { from: LOCAL_NOTES, to: ORG_NOTES, key: 'notes' };
    expect(await store.rewriteBatch(rewrite, 10)).toBe(1);
    await store.recordMerge(rewrite);
    expectOk(await repository.save(stale));
    expect(await valuesOf(id)).toEqual([{ ...notes, fieldId: ORG_NOTES }]);
    expect(await tickets.collection.countDocuments({ 'pii.customFieldTexts.fieldId': toBinary(LOCAL_NOTES) })).toBe(0);
  });

  it('keeps a value of the old id as it is when the ticket already holds the organization field: never two values of one field', async () => {
    const id = await aTicketWith([plan('pro'), { ...plan('basic', 'Básico'), fieldId: ORG_PLAN, key: 'Plan' }]);
    await store.recordMerge(RENAME);
    expectOk(await repository.save((await repository.findById(id)).unwrap()));
    expect((await valuesOf(id)).map((v) => v.fieldId)).toEqual([LOCAL_PLAN, ORG_PLAN]);
  });

  it('maps the merges of the tenant of the work in progress only (ADR-0030)', async () => {
    const id = await aTicketWith([plan('pro')]);
    await inTenant(OTHER_TENANT_ID, () => store.recordMerge(RENAME));
    expectOk(await repository.save((await repository.findById(id)).unwrap()));
    expect((await valuesOf(id))[0]?.fieldId).toBe(LOCAL_PLAN);
  });

  /** A unification of the product's `plan` (option `pro`) into the organization's `Plan` (`basic`, `pro`), started over the tickets that exist when it is called. */
  const aRunningUnification = async (seed: (value: (v: string) => TicketCustomFieldValue, orgPlan: string) => Promise<void>) => {
    const organizations = new InMemoryOrganizationCustomFieldCatalogRepository();
    const catalogs = new InMemoryCustomFieldCatalogRepository();
    const unifications = new InMemoryCustomFieldUnificationRepository();
    const organization = expectOk(OrganizationCustomFieldCatalog.open(TEST_TENANT_ID));
    const orgPlan = expectOk(organization.addField({ key: 'Plan', label: 'Plan', type: 'SELECT', options: [{ value: 'basic', label: 'Básico' }, { value: 'pro', label: 'Pro' }] }, system()));
    expectOk(await organizations.save(organization));
    const catalog = expectOk(CustomFieldCatalog.open(PRODUCT));
    const local = expectOk(catalog.addField({ key: 'plan', label: 'Plan', type: 'SELECT', options: [{ value: 'pro', label: 'Pro' }] }, system()));
    expectOk(catalog.startUnification(local, organization.field(orgPlan) as never, system()));
    expectOk(await catalogs.save(catalog));
    const value = (v: string): TicketCustomFieldValue => ({ fieldId: local, key: 'plan', type: 'SELECT', fill: 'MANUAL', value: v, label: 'Pro' });
    await seed(value, orgPlan);
    const unification = CustomFieldUnification.start({ productId: PRODUCT, localFieldId: local, organizationFieldId: orgPlan, key: 'Plan', tickets: 1 }, system());
    expectOk(await unifications.save(unification));
    const runWith = (racing: MongoCustomFieldUnificationTickets) =>
      new RunCustomFieldUnification({
        unifications, catalogs, organizations, trees: new InMemoryTopicTreeRepository(), tickets: racing, automations: new InMemoryCustomFieldUnificationAutomations(),
        unitOfWork: runner, contexts, logger: new FakeAppLogger(),
      });
    return { unifications, unification, local, orgPlan, value, runWith };
  };

  it('completes a unification over a ticket that already holds the organization field: its value is kept once and the run ends (no pass left holding the old id)', async () => {
    let both = '';
    const { unifications, unification, local, orgPlan, runWith } = await aRunningUnification(async (localValue, target) => {
      both = await aTicketWith([localValue('pro'), { ...localValue('basic'), fieldId: target, key: 'Plan', label: 'Básico' }]);
    });
    expect(await runWith(store).execute({ tenantId: TEST_TENANT_ID, unificationId: unification.id })).toBe('DONE');
    expect(await valuesOf(both)).toEqual([{ fieldId: orgPlan, key: 'Plan', type: 'SELECT', fill: 'MANUAL', value: 'basic', label: 'Básico' }]);
    expect(await store.countHolding(local)).toBe(0);
    expect((await unifications.findById(unification.id)).unwrap().toSnapshot()).toMatchObject({ status: 'COMPLETED' });
  });

  it('completes a unification only when, inside the unit of work that completes, no ticket holds the old id (a save between the last empty batch and the completion)', async () => {
    const { unifications, unification, local, orgPlan, value, runWith } = await aRunningUnification(async (localValue) => {
      await aTicketWith([localValue('pro')]);
    });
    let late: string | undefined;
    const racing = new MongoCustomFieldUnificationTickets(scoped(tickets), scoped(merges));
    const rewriteBatch = racing.rewriteBatch.bind(racing);
    racing.rewriteBatch = async (rewrite, limit) => {
      const count = await rewriteBatch(rewrite, limit);
      // The last pass found none; a save that read the merges before the switch committed lands now, with the old id, before the completion.
      if (count === 0 && late === undefined && (await unifications.findById(unification.id)).unwrap().step === 'FINAL_PASS') late = await aTicketWith([value('pro')]);
      return count;
    };
    const run = runWith(racing);
    expect(await run.execute({ tenantId: TEST_TENANT_ID, unificationId: unification.id })).toBe('DONE');
    expect(late).toBeDefined();
    expect(await store.countHolding(local)).toBe(0);
    expect((await valuesOf(late as string))[0]).toMatchObject({ fieldId: orgPlan, key: 'Plan', value: 'pro' });
    expect((await unifications.findById(unification.id)).unwrap().toSnapshot()).toMatchObject({ status: 'COMPLETED', rewritten: { tickets: 2 } });
  });

  it('gives one product\'s tickets back to its field (a failed unification), never touching the organization field in another product', async () => {
    const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
    const orgValue = { ...plan('pro'), fieldId: ORG_PLAN, key: 'Plan' };
    const mine = await aTicketWith([notes, orgValue]);
    const theirs = await aTicketWith([orgValue], OTHER_PRODUCT);
    const back = { from: ORG_PLAN, to: LOCAL_PLAN, key: 'plan' };
    expect(await store.countHoldingIn(PRODUCT, ORG_PLAN)).toBe(1);
    expect(await store.rewriteProductBatch(PRODUCT, back, 10)).toBe(1);
    expect(await store.rewriteProductBatch(PRODUCT, back, 10)).toBe(0);
    expect(await valuesOf(mine)).toEqual([notes, plan('pro')]);
    expect(await valuesOf(theirs)).toEqual([orgValue]);
    expect(await store.countHoldingIn(PRODUCT, ORG_PLAN)).toBe(0);
    expect(await store.countHoldingIn(OTHER_PRODUCT, ORG_PLAN)).toBe(1);
    expect(await inTenant(OTHER_TENANT_ID, () => store.countHoldingIn(OTHER_PRODUCT, ORG_PLAN))).toBe(0);
  });

  it('reads only ticket ids to rewrite them: no value reaches the process', async () => {
    await aTicketWith([notes]);
    const scopedTickets = scoped(tickets);
    const find = vi.spyOn(scopedTickets, 'find');
    await new MongoCustomFieldUnificationTickets(scopedTickets, scoped(merges)).rewriteBatch({ from: LOCAL_NOTES, to: ORG_NOTES, key: 'notes' }, 10);
    expect(find).toHaveBeenCalledTimes(1);
    expect(find.mock.calls[0]?.[1]).toMatchObject({ projection: { _id: 1 } });
    expect(JSON.stringify(await find.mock.results[0]?.value)).not.toContain(CANARY_TEXT);
  });

  it('tells whether a ticket holds an option value the organization field lacks, for a SELECT and a MULTI_SELECT, without other fields interfering', async () => {
    await aTicketWith([plan('pro'), { ...other, value: 99 }]);
    await aTicketWith([{ fieldId: OTHER, key: 'tags', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['a', 'b'], label: ['A', 'B'] }]);
    expect(await store.holdsValueOutside(LOCAL_PLAN, 'SELECT', ['basic', 'pro'])).toBe(false);
    expect(await store.holdsValueOutside(LOCAL_PLAN, 'SELECT', ['basic'])).toBe(true);
    expect(await store.holdsValueOutside(OTHER, 'MULTI_SELECT', ['a', 'b', 'c'])).toBe(false);
    expect(await store.holdsValueOutside(OTHER, 'MULTI_SELECT', ['a'])).toBe(true);
  });

  it('finds the tickets of a field through the multikey index of the inbox filter, never by scanning the collection (no new index)', async () => {
    for (let i = 0; i < 30; i += 1) await aTicketWith(i % 3 === 0 ? [plan('pro')] : [other]);
    const filter = { tenantId: toBinary(TEST_TENANT_ID), 'customFields.fieldId': toBinary(LOCAL_PLAN) };
    const explained = JSON.stringify(await tickets.collection.find(filter as never, { projection: { _id: 1 } }).explain('queryPlanner'));
    expect(explained).toContain('ticket_custom_field_values');
    expect(explained).not.toContain('COLLSCAN');
  });

  it('counts, checks and rewrites the tickets of the tenant of the work in progress only (ADR-0030)', async () => {
    const id = await aTicketWith([plan('pro')]);
    expect(await inTenant(OTHER_TENANT_ID, () => store.countHolding(LOCAL_PLAN))).toBe(0);
    expect(await inTenant(OTHER_TENANT_ID, () => store.holdsValueOutside(LOCAL_PLAN, 'SELECT', ['basic']))).toBe(false);
    expect(await store.holdsValueOutside(LOCAL_PLAN, 'SELECT', ['basic'])).toBe(true);
    expect(await inTenant(OTHER_TENANT_ID, () => store.rewriteBatch(RENAME, 10))).toBe(0);
    expect((await valuesOf(id))[0]?.fieldId).toBe(LOCAL_PLAN);
    expect(await store.countHolding(LOCAL_PLAN)).toBe(1);
  });

  // ADR-0143 §3: a FILE value's files carry the id of their field, which the rewrite changes with the value.
  describe('the files of a FILE field', () => {
    const LOCAL_FILES = '00000000-0000-7000-8000-00000000a010';
    const ORG_FILES = '00000000-0000-7000-8000-00000000f010';
    const fileValue = (ids: string[], fieldId = LOCAL_FILES): TicketCustomFieldValue => ({ fieldId, key: 'plans', type: 'FILE', fill: 'MANUAL', value: ids });
    let next = 0;
    const aFile = async (ticketId: string, customFieldId: string | undefined): Promise<string> => {
      const id = `00000000-0000-7000-8000-${String((next += 1)).padStart(12, '1')}`;
      const upload = expectOk(Attachment.upload({ id, ticketId, agentId: CONTACT, filename: 'plano.pdf', type: 'pdf', size: 10, sha256: 'a'.repeat(64), scanStatus: ScanStatus.CLEAN, uploadedAt: new Date('2026-12-01T00:00:00.000Z') }, AttachmentLimits.DEFAULTS));
      await files.add(Attachment.fromSnapshot({ ...upload.toSnapshot(), state: AttachmentState.LINKED, messageId: null, ...(customFieldId === undefined ? {} : { customFieldId }) } as never));
      return id;
    };
    const fieldOf = async (id: string) => (await files.findById(id)).unwrap().customFieldId;

    it('gives the files of the ticket\'s value the organization field\'s id with the value, and touches no other file', async () => {
      const ticket = await aTicketWith([fileValue([])]);
      const [inField, elsewhere, loose] = [await aFile(ticket, LOCAL_FILES), await aFile(ticket, OTHER), await aFile(ticket, undefined)];
      const untouched = await aTicketWith([other]);
      const strayFile = await aFile(untouched, LOCAL_FILES); // a ticket the pass does not take
      expect(await store.rewriteBatch({ from: LOCAL_FILES, to: ORG_FILES, key: 'plans' }, 1)).toBe(1);
      expect(await valuesOf(ticket)).toEqual([fileValue([], ORG_FILES)]);
      expect(await fieldOf(inField)).toBe(ORG_FILES);
      expect(await fieldOf(elsewhere)).toBe(OTHER);
      expect(await fieldOf(loose)).toBeUndefined();
      expect(await fieldOf(strayFile)).toBe(LOCAL_FILES);
      expect((await files.findById(inField)).unwrap().toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, ticketId: ticket });
    });

    it('takes the files of a dropped value out of the field when the ticket already holds the organization field, keeping that value\'s files', async () => {
      const ticket = await aTicketWith([fileValue([]), fileValue([], ORG_FILES)]);
      const [dropped, kept] = [await aFile(ticket, LOCAL_FILES), await aFile(ticket, ORG_FILES)];
      expect(await store.rewriteBatch({ from: LOCAL_FILES, to: ORG_FILES, key: 'plans' }, 10)).toBe(1);
      expect(await fieldOf(dropped)).toBeUndefined();
      expect((await files.findById(dropped)).unwrap().toSnapshot()).toMatchObject({ state: AttachmentState.LINKED, ticketId: ticket });
      expect(await fieldOf(kept)).toBe(ORG_FILES);
    });

    it('gives the files back to the product\'s field in the revert of a failed unification', async () => {
      const ticket = await aTicketWith([fileValue([], ORG_FILES)]);
      const file = await aFile(ticket, ORG_FILES);
      expect(await store.rewriteProductBatch(PRODUCT, { from: ORG_FILES, to: LOCAL_FILES, key: 'plans' }, 10)).toBe(1);
      expect(await fieldOf(file)).toBe(LOCAL_FILES);
    });
  });
});
