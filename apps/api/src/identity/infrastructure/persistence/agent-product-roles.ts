import type { ProductDataEraser, ProductErasureTarget } from '../../../products/application/ports/product-data-eraser.js';
import type { ProductMember, ProductMemberReader } from '../../../products/application/ports/product-member.reader.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { AgentDoc } from './agent.schema.js';

const inEitherApplication = (product: Binary): Record<string, unknown> => ({ $or: [{ 'memberships.productId': product }, { 'knowledgeMemberships.productId': product }] });

/**
 * ADR-0115 §3, for the identity context: the agents that hold a role in a product (the products port `ProductMemberReader`, newest first, by the index
 * `memberships.productId + _id`; only the id and the display name), in Desk or in either application (Dojo's roles are a list of their own, ADR-0170 §9), and the eraser that takes the role away from each when the product is deleted (the products port
 * `ProductDataEraser`). The agents stay, at a new version, so a writer that loaded one before conflicts. Their sessions follow: roles are read from Tasuke on every
 * request (golden rule 9).
 */
export class AgentProductRoles implements ProductMemberReader, ProductDataEraser {
  readonly name = 'identity.agent-roles';

  constructor(private readonly agents: TenantScopedCollection<AgentDoc>) {}

  listWithRole(productId: string): Promise<readonly ProductMember[]> {
    return this.list(productId, (product) => ({ 'memberships.productId': product }));
  }

  listWithAnyRole(productId: string): Promise<readonly ProductMember[]> {
    return this.list(productId, inEitherApplication);
  }

  private async list(productId: string, filterOf: (product: Binary) => Record<string, unknown>): Promise<readonly ProductMember[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return [];
    const docs = await this.agents.find(filterOf(toBinary(product)), { projection: { _id: 1, displayName: 1 }, sort: { _id: -1 } });
    return docs.map((doc) => ({ id: fromBinary(doc._id), name: doc.displayName }));
  }

  count(): Promise<Record<string, never>> {
    return Promise.resolve({}); // the agents that lose a role are listed, not counted
  }

  async erase(target: ProductErasureTarget): Promise<undefined> {
    const productId = toBinary(target.productId);
    await this.agents.updateMany(inEitherApplication(productId), { $pull: { memberships: { productId }, knowledgeMemberships: { productId } }, $inc: { version: 1 } });
    return undefined;
  }
}
