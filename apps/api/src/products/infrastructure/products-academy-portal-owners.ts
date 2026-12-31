import type { AcademyPortalOwnerFacts, AcademyPortalOwners } from '../../knowledge/application/ports/academy-portal-owners.js';
import type { AcademyPortalOwner } from '../../knowledge/domain/academy-portal.js';
import type { Option } from '../../shared/kernel/result.js';
import { None } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { ProductGroupRepository } from '../domain/product-group.repository.js';
import type { ProductRepository } from '../domain/product.repository.js';

const factsOf = ({ name, customerIdentity, active = true }: { readonly name: string; readonly customerIdentity: object | null; readonly active?: boolean }): AcademyPortalOwnerFacts => ({
  name,
  identified: customerIdentity !== null,
  active,
});

/** Implements the knowledge port (ADR-0176 §1): the name of a product or a group, and whether it says how it signs its customers; never its issuer nor its keys. */
export class ProductsAcademyPortalOwners implements AcademyPortalOwners {
  constructor(
    private readonly products: Pick<ProductRepository, 'findById'>,
    private readonly groups: Pick<ProductGroupRepository, 'findById' | 'findAll'>,
  ) {}

  async find({ productId, groupId }: AcademyPortalOwner): Promise<Option<AcademyPortalOwnerFacts>> {
    const id = canonicalUuid(productId ?? groupId);
    if (id === undefined) return None; // BSON UUIDs would throw on it
    return productId === undefined ? (await this.groups.findById(id)).map(factsOf) : (await this.products.findById(id)).map(factsOf);
  }

  async productsOf({ productId, groupId }: AcademyPortalOwner): Promise<readonly string[]> {
    const id = canonicalUuid(productId ?? groupId);
    if (id === undefined) return [];
    const group = productId === undefined ? await this.groups.findById(id) : undefined;
    const members = group === undefined ? [id] : group.isSome() ? group.unwrap().members : [];
    const found = await Promise.all(members.map((member) => this.products.findById(member)));
    return members.filter((_, index) => found[index]?.isSome() && found[index].unwrap().active);
  }

  async groupsWith(productId: string): Promise<readonly string[]> {
    const id = canonicalUuid(productId) ?? productId;
    return (await this.groups.findAll()).filter(({ members }) => members.includes(id)).map((group) => group.id);
  }
}
