import type { DisclosedContact, PersonDataSource } from '../../../privacy/application/ports/person-data.js';
import type { ProductReader } from '../../../products/application/ports/product.reader.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { CompanyReader } from '../../application/ports/company.reader.js';
import type { ContactDoc } from './contact.schema.js';

export interface ContactsPersonDataNames {
  readonly companies: Pick<CompanyReader, 'namesOf'>;
  readonly products: Pick<ProductReader, 'page'>;
  readonly groups: { findAll(): Promise<ReadonlyArray<{ readonly id: string; readonly name: string }>> };
}

/** ADR-0191 §3: their contact data, their company and how each product names them. Nothing is logged. */
export class ContactsPersonDataSource implements PersonDataSource<'contacts'> {
  readonly context = 'contacts';

  constructor(
    private readonly contacts: TenantScopedCollection<ContactDoc>,
    private readonly names: ContactsPersonDataNames,
  ) {}

  async read(contactIds: readonly string[]): Promise<readonly DisclosedContact[]> {
    if (contactIds.length === 0) return [];
    const docs = await this.contacts.driver.find(
      { _id: { $in: contactIds.map(toBinary) } },
      { projection: { 'pii.displayName': 1, 'pii.email': 1, companyId: 1, identities: 1, groupIdentities: 1 }, sort: { _id: 1 } },
    );
    const companyIds = [...new Set(docs.flatMap(({ companyId }) => (companyId ? [fromBinary(companyId)] : [])))];
    const productIds = [...new Set(docs.flatMap(({ identities }) => identities.map(({ productId }) => fromBinary(productId))))];
    const [companies, products, groups] = await Promise.all([
      companyIds.length === 0 ? new Map<string, string>() : this.names.companies.namesOf(companyIds),
      productIds.length === 0 ? [] : this.names.products.page({ productIds, limit: productIds.length }),
      docs.some(({ groupIdentities }) => groupIdentities?.length) ? this.names.groups.findAll() : [],
    ]);
    const named = new Map([...products, ...groups].map(({ id, name }) => [id, name]));
    const identityOf = (id: Parameters<typeof fromBinary>[0], externalUserId: string) => ({ productName: named.get(fromBinary(id)) ?? null, externalUserId });
    return docs.map(({ pii, companyId, identities, groupIdentities }) => ({
      name: pii.displayName,
      email: pii.email,
      companyName: companyId ? (companies.get(fromBinary(companyId)) ?? null) : null,
      identities: [...identities.map((it) => identityOf(it.productId, it.externalUserId)), ...(groupIdentities ?? []).map((it) => identityOf(it.groupId, it.externalUserId))],
    }));
  }
}
