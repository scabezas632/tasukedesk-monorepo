import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-custom-field-catalog.repository.js';
import { InMemoryOrganizationCustomFieldCatalogRepository } from '../../../../test/in-memory/in-memory-organization-custom-field-catalog.repository.js';
import { ProductGroupWorld } from '../../../../test/support/product-group-world.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { CustomFieldCatalog } from '../../domain/custom-field-catalog.js';
import { CustomerFormAliasNotAvailableError, CustomerFormRequiresAliasError } from '../../domain/custom-field.errors.js';
import type { ProductGroup } from '../../domain/product-group.js';
import { GetCustomerForm } from '../custom-field-reads.js';
import { CustomerProductSource } from '../customer-product-source.js';

const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const UNKNOWN_ALIAS = '00000000-0000-7000-8000-0000000000e1';
const groupCustomer = (groupId: string): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, groupId, companyScope: false });
const productCustomer = (productId: string): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, productId, companyScope: false });

// ADR-0118 §10 over ADR-0116 §9: a group's widget reads the form of the product of the alias the customer chose (`GET /v1/me/form?aliasId=`), never naming the product.
describe('GetCustomerForm for a group', () => {
  let world: ProductGroupWorld;
  let catalogs: InMemoryCustomFieldCatalogRepository;
  let form: GetCustomerForm;
  let helpDeskId: string;
  let billingId: string;
  let help: Record<string, string>;
  let billing: Record<string, string>;
  let group: ProductGroup;
  let projectField: string;

  const fieldOf = async (productId: string, key: string): Promise<string> => {
    const found = await catalogs.findByProduct(productId);
    const catalog = found.isSome() ? found.unwrap() : expectOk(CustomFieldCatalog.open(productId));
    const fieldId = expectOk(catalog.addField({ key, label: key, type: 'TEXT' }, world.seedContext()));
    expectOk(await catalogs.save(catalog));
    return fieldId;
  };
  const aliasOf = async (productId: string, topicId: string | undefined, label: string): Promise<string> => {
    const aliasId = expectOk(group.addAlias({ productId, topicId: topicId ?? '', label }, world.seedContext()));
    expectOk(await world.groups.save(group));
    group = await world.group(group.id);
    return aliasId;
  };

  beforeEach(async () => {
    world = new ProductGroupWorld();
    catalogs = new InMemoryCustomFieldCatalogRepository();
    form = new GetCustomerForm(catalogs, world.trees, new CustomerProductSource(world.groups, world.products, world.trees), new InMemoryOrganizationCustomFieldCatalogRepository(), { suggestsArticles: (id) => Promise.resolve(id === billingId) });
    helpDeskId = (await world.aProduct('Mesa de Ayuda', 'MDA')).id;
    billingId = (await world.aProduct('Facturaciones', 'FAC')).id;
    help = await world.topicsOf(helpDeskId, [
      ['Anomalía en el sistema', null],
      ['Reportes', 'Anomalía en el sistema'],
      ['Capacitación', null],
    ]);
    billing = await world.topicsOf(billingId, [['Baja de Proyecto', null]]);
    projectField = await fieldOf(helpDeskId, 'projectId');
    await fieldOf(billingId, 'invoiceNumber');
    group = await world.aGroup('Portal', [helpDeskId, billingId]);
  });

  it("answers the form of the alias's product, with only the topics under the alias's level-1 topic, and never the product", async () => {
    const aliasId = await aliasOf(helpDeskId, help['Anomalía en el sistema'], 'Algo no funciona');
    const view = expectOk(await form.execute({ actor: groupCustomer(group.id), aliasId: aliasId.toUpperCase() }));
    expect(view.fields.map((field) => field.key)).toEqual(['projectId']);
    expect(view.fields[0]?.id).toBe(projectField);
    expect(view.topics.map((topic) => topic.topicId).sort()).toEqual([help['Anomalía en el sistema'], help['Reportes']].sort());
    expect(JSON.stringify(view)).not.toContain(helpDeskId);
  });

  it('reads the form of each product through its own alias', async () => {
    const aliasId = await aliasOf(billingId, billing['Baja de Proyecto'], 'Dar de baja un proyecto');
    expect(expectOk(await form.execute({ actor: groupCustomer(group.id), aliasId })).fields.map((field) => field.key)).toEqual(['invoiceNumber']);
  });

  it("says whether the alias's product suggests articles (ADR-0170 §4)", async () => {
    const [helping, invoicing] = [await aliasOf(helpDeskId, help['Capacitación'], 'Aprender'), await aliasOf(billingId, billing['Baja de Proyecto'], 'Dar de baja un proyecto')];
    expect(expectOk(await form.execute({ actor: groupCustomer(group.id), aliasId: helping })).suggestsArticles).toBe(false);
    expect(expectOk(await form.execute({ actor: groupCustomer(group.id), aliasId: invoicing })).suggestsArticles).toBe(true);
  });

  it('refuses a group customer that names no alias', async () => {
    expectErr(await form.execute({ actor: groupCustomer(group.id) }), CustomerFormRequiresAliasError);
  });

  it('refuses an alias the group does not offer now: unknown, of another group, its product inactive or its topic archived', async () => {
    const other = await world.aGroup('Otro portal', [helpDeskId]);
    const foreign = expectOk(other.addAlias({ productId: helpDeskId, topicId: help['Anomalía en el sistema'] ?? '', label: 'Ajeno' }, world.seedContext()));
    expectOk(await world.groups.save(other));
    const training = await aliasOf(helpDeskId, help['Capacitación'], 'Capacitación');
    const baja = await aliasOf(billingId, billing['Baja de Proyecto'], 'Dar de baja un proyecto');
    await world.archiveTopic(help['Capacitación'] ?? '');
    await world.deactivate(billingId);
    for (const aliasId of [UNKNOWN_ALIAS, foreign, training, baja]) {
      expectErr(await form.execute({ actor: groupCustomer(group.id), aliasId }), CustomerFormAliasNotAvailableError);
    }
  });

  it("refuses an alias sent through a product's widget, as opening a ticket does", async () => {
    const aliasId = await aliasOf(helpDeskId, help['Anomalía en el sistema'], 'Algo no funciona');
    expectErr(await form.execute({ actor: productCustomer(helpDeskId), aliasId }), CustomerFormAliasNotAvailableError);
    expect(expectOk(await form.execute({ actor: productCustomer(helpDeskId) })).fields.map((field) => field.key)).toEqual(['projectId']);
  });
});
