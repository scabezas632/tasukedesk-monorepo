import type { ProductDataEraser, ProductErasureTarget } from '../../../products/application/ports/product-data-eraser.js';
import type { ProductMember, ProductMemberReader } from '../../../products/application/ports/product-member.reader.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import type { AgentDoc } from './agent.schema.js';

/**
 * ADR-0114 §3, for the identity context: the agents that hold a role in a product (the products port `ProductMemberReader`, newest first, by the index
 * `memberships.productId + _id`; only the id and the display name), and the eraser that takes the role away from each when the product is deleted (the products port
 * `ProductDataEraser`). The agents stay, at a new version, so a writer that loaded one before conflicts. Their sessions follow: roles are read from Tasuke on every
 * request (golden rule 9).
 */
export class AgentProductRoles implements ProductMemberReader, ProductDataEraser {
  readonly name = 'identity.agent-roles';

  constructor(private readonly agents: TenantScopedCollection<AgentDoc>) {}

  async listWithRole(productId: string): Promise<readonly ProductMember[]> {
    const product = canonicalUuid(productId);
    if (product === undefined) return [];
    const docs = await this.agents.find({ 'memberships.productId': toBinary(product) }, { projection: { _id: 1, displayName: 1 }, sort: { _id: -1 } });
    return docs.map((doc) => ({ id: fromBinary(doc._id), name: doc.displayName }));
  }

  count(): Promise<Record<string, never>> {
    return Promise.resolve({}); // the agents that lose a role are listed, not counted
  }

  async erase(target: ProductErasureTarget): Promise<undefined> {
    const productId = toBinary(target.productId);
    await this.agents.updateMany({ 'memberships.productId': productId }, { $pull: { memberships: { productId } }, $inc: { version: 1 } });
    return undefined;
  }
}
