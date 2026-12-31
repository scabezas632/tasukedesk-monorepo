import type { Connection } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { AUDIT_ENTRY_REPOSITORY } from '../src/audit/audit.tokens.js';
import type { AuditEntryRepository } from '../src/audit/domain/audit-entry.repository.js';
import { AddStatus } from '../src/products/application/add-status.js';
import { AddTopic } from '../src/products/application/add-topic.js';
import { ArchiveStatus } from '../src/products/application/archive-status.js';
import { ArchiveTopic } from '../src/products/application/archive-topic.js';
import { ConfigureCustomerIdentity } from '../src/products/application/configure-customer-identity.js';
import { CreateProduct } from '../src/products/application/create-product.js';
import { PublishWorkflowVersion } from '../src/products/application/publish-workflow-version.js';
import { RenameStatus } from '../src/products/application/rename-status.js';
import { RenameTopic } from '../src/products/application/rename-topic.js';
import { SetDefaultNewStatus } from '../src/products/application/set-default-new-status.js';
import { CustomerIssuerTakenError, InvalidCustomerIdentityError } from '../src/products/domain/product.errors.js';
import { StatusReferencedByWorkflowError } from '../src/products/domain/status.errors.js';
import type { StatusCatalogRepository } from '../src/products/domain/status-catalog.repository.js';
import type { WorkflowRepository } from '../src/products/domain/workflow.repository.js';
import { STATUS_CATALOG_REPOSITORY, WORKFLOW_REPOSITORY } from '../src/products/products.tokens.js';
import { EVENT_DISPATCHER } from '../src/shared/infrastructure/messaging/messaging.tokens.js';
import type { InProcessEventDispatcher } from '../src/shared/infrastructure/messaging/in-process-event-dispatcher.js';
import { MONGO_CONNECTION } from '../src/shared/infrastructure/persistence/persistence.tokens.js';
import type { ActorRef } from '../src/shared/kernel/actor-ref.js';
import { FakeClock, TTL_SAFE_EPOCH } from './fakes/fake-clock.js';
import { FakeIdGenerator } from './fakes/fake-id-generator.js';
import { createTestApp } from './support/app.js';
import type { TestApp } from './support/app.js';
import { expectErr, expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';

const admin = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: true, memberships: [], teamIds: [] } as const satisfies ActorRef;
const adminOf = (productId: string): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad02', tenantAdmin: false, memberships: [{ productId, role: 'PRODUCT_ADMIN' }], teamIds: [] });

/** ADR-0020 through the real AppModule: the seed, the use cases, the event contracts and the audit trail. */
describe('a product and its configuration through the app', () => {
  let testApp: TestApp;
  let dispatcher: InProcessEventDispatcher;
  let connection: Connection;
  let audit: AuditEntryRepository;
  let catalogs: StatusCatalogRepository;
  let workflows: WorkflowRepository;

  beforeAll(async () => {
    testApp = await createTestApp({ clock: new FakeClock(TTL_SAFE_EPOCH), ids: new FakeIdGenerator() });
    dispatcher = testApp.get<InProcessEventDispatcher>(EVENT_DISPATCHER);
    await dispatcher.stop(); // driven by hand: deterministic
    connection = testApp.get<Connection>(MONGO_CONNECTION);
    audit = testApp.get<AuditEntryRepository>(AUDIT_ENTRY_REPOSITORY);
    catalogs = testApp.get<StatusCatalogRepository>(STATUS_CATALOG_REPOSITORY);
    workflows = testApp.get<WorkflowRepository>(WORKFLOW_REPOSITORY);
  });
  afterAll(async () => {
    await testApp.close();
  });
  beforeEach(async () => {
    await Promise.all(['products', 'status_catalogs', 'workflows', 'topic_trees', 'outbox', 'inbox', 'audit_entries'].map((name) => connection.collection(name).deleteMany({})));
  });

  it('creates a usable product: eight statuses, the default workflow, and the audited events of the product, its catalog and its workflow, none carrying a name', async () => {
    const { productId } = expectOk(await testApp.get(CreateProduct).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU', ownerMembership: false, timeZone: 'America/Santiago' }));
    await dispatcher.drain();

    const catalog = (await catalogs.findByProduct(productId)).unwrap().toSnapshot();
    expect(catalog.statuses).toHaveLength(8);
    const workflow = (await workflows.findCurrent(productId)).unwrap().toSnapshot();
    expect([workflow.number, workflow.transitions.length]).toEqual([1, 13]);

    const events = [
      ...(await audit.listByAggregate('Product', productId)),
      ...(await audit.listByAggregate('StatusCatalog', productId)),
      ...(await audit.listByAggregate('Workflow', workflow.id)),
    ];
    expect(events.map((e) => [e.eventType, e.facts])).toEqual([
      ['products.product-created', { productId, prefix: 'IBU' }],
      ['products.status-catalog-seeded', { productId, count: 8 }],
      ['products.workflow-version-published', { productId, workflowId: workflow.id, from: null, to: 1 }],
    ]);
    expect(JSON.stringify(events)).not.toMatch(/Nuevo|Resuelto|Cerrado|iBuilder/);
  });

  it('configures how the product verifies its customers (ADR-0023): audited without the issuer or the URL, and one issuer per product', async () => {
    const { productId } = expectOk(await testApp.get(CreateProduct).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU', ownerMembership: false, timeZone: 'America/Santiago' }));
    const other = expectOk(await testApp.get(CreateProduct).execute({ actor: admin, name: 'Finance', prefix: 'FIN', ownerMembership: false, timeZone: 'America/Santiago' })).productId;
    const identity = { issuer: 'https://auth.acme.example.com', jwksUri: 'https://auth.acme.example.com/.well-known/jwks.json' };

    expectOk(await testApp.get(ConfigureCustomerIdentity).execute({ actor: adminOf(productId), productId, ...identity, algorithms: ['ES256'] }));
    expectErr(await testApp.get(ConfigureCustomerIdentity).execute({ actor: adminOf(other), productId: other, ...identity }), CustomerIssuerTakenError);
    expectErr(await testApp.get(ConfigureCustomerIdentity).execute({ actor: adminOf(productId), productId, issuer: identity.issuer, jwksUri: 'http://10.0.0.5/jwks.json' }), InvalidCustomerIdentityError);
    await dispatcher.drain();

    const entries = (await audit.listByAggregate('Product', productId)).filter((e) => e.eventType === 'products.customer-identity-configured');
    expect(entries.map((e) => [e.actor, e.facts])).toEqual([[{ type: 'AGENT', id: '00000000-0000-7000-8000-00000000ad02' }, { productId }]]);
    expect(JSON.stringify(await connection.collection('audit_entries').find({}).toArray())).not.toMatch(/auth\.acme\.example\.com|jwks/);
    expect(await connection.collection('outbox').countDocuments({ type: 'products.customer-identity-configured' })).toBe(1); // the refused attempts left nothing
  });

  it('configures the product through the use cases: a status, the next workflow version on top of it, and topics', async () => {
    const { productId } = expectOk(await testApp.get(CreateProduct).execute({ actor: admin, name: 'iBuilder', prefix: 'IBU', ownerMembership: false, timeZone: 'America/Santiago' }));
    const productAdmin = adminOf(productId);
    const { statusId } = expectOk(await testApp.get(AddStatus).execute({ actor: productAdmin, productId, name: 'Esperando proveedor', category: 'WAITING_CUSTOMER' }));
    const catalog = (await catalogs.findByProduct(productId)).unwrap().toSnapshot();
    const [nuevo, inProgress] = ['Nuevo', 'En progreso'].map((name) => catalog.statuses.find((s) => s.name === name)!.id) as [string, string];
    expectOk(await testApp.get(RenameStatus).execute({ actor: productAdmin, productId, statusId, name: 'Esperando a un tercero' }));
    expectOk(await testApp.get(PublishWorkflowVersion).execute({ actor: productAdmin, productId, basedOnVersion: 1, transitions: [{ fromStatusId: inProgress, toStatusId: statusId }, { fromStatusId: statusId, toStatusId: inProgress }] }));
    // ADR-0027: version 2 points at the status, so it cannot be archived until a version without it is published.
    expectErr(await testApp.get(ArchiveStatus).execute({ actor: productAdmin, productId, statusId }), StatusReferencedByWorkflowError);
    expectOk(await testApp.get(PublishWorkflowVersion).execute({ actor: productAdmin, productId, basedOnVersion: 2, transitions: [{ fromStatusId: nuevo, toStatusId: inProgress }] }));
    expectOk(await testApp.get(ArchiveStatus).execute({ actor: productAdmin, productId, statusId }));
    const recibido = expectOk(await testApp.get(AddStatus).execute({ actor: productAdmin, productId, name: 'Recibido', category: 'NEW' })).statusId;
    expectOk(await testApp.get(SetDefaultNewStatus).execute({ actor: productAdmin, productId, statusId: recibido }));
    const { topicId } = expectOk(await testApp.get(AddTopic).execute({ actor: productAdmin, productId, name: 'Facturación' }));
    expectOk(await testApp.get(RenameTopic).execute({ actor: productAdmin, topicId, name: 'Cobros' }));
    expectOk(await testApp.get(ArchiveTopic).execute({ actor: productAdmin, topicId }));

    expect((await workflows.findCurrent(productId)).unwrap().number).toBe(3);
    expect((await workflows.findVersion(productId, 1)).unwrap().toSnapshot().transitions).toHaveLength(13); // version 1 is untouched
    expect((await workflows.findVersion(productId, 2)).unwrap().toSnapshot().transitions).toHaveLength(2); // and so is version 2, which still points at the archived status
    await dispatcher.drain();
    const types = (await connection.collection('audit_entries').find({}).toArray()).map((e) => e['eventType'] as string);
    // Exactly what happened, once each: a refused archiving and a duplicate delivery would both show up here.
    expect([...types].sort()).toEqual([
      'products.product-created', 'products.status-catalog-seeded', 'products.team-created',
      'products.status-added', 'products.status-added', 'products.status-renamed', 'products.status-archived', 'products.default-new-status-changed',
      'products.workflow-version-published', 'products.workflow-version-published', 'products.workflow-version-published',
      'products.topic-added', 'products.topic-renamed', 'products.topic-archived',
      'automations.rule-created', // ADR-0085 §8: the new product's disabled auto-close example
      'automations.rule-created', 'automations.rule-created', // ADR-0085 §9: its pre-created acknowledgement and escalation notice rules
      'automations.rule-created', 'automations.rule-created', // ADR-0095 sections 6 and 10: «Aviso al mover» and «Aviso al dividir»
      'analytics.report-dashboard-created', // ADR-0192 §7: its dashboard «General»
    ].sort());
    expect(JSON.stringify(await connection.collection('audit_entries').find({}).toArray())).not.toMatch(/Esperando a un tercero|Recibido|Facturación|Cobros/);
  });
});
