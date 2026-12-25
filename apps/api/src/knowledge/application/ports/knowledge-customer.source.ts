import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';

/** Of which products a customer reads the academy, and by what they go through it (ADR-0170 §2, §8). */
export interface CustomerAcademy {
  readonly productIds: readonly string[];
  /** The aliases a group offers now, each a level-1 topic of one of its products (ADR-0116 §9), in the order of its administrator. Absent for a product, which is gone through by its topics. */
  readonly aliases?: ReadonlyArray<{ readonly id: string; readonly label: string; readonly productId: string; readonly topicId: string }>;
}

/** Of which products a customer reads what is published (ADR-0170 §2, ADR-0116 §9). Implemented by products. */
export interface KnowledgeCustomerSource {
  /**
   * The product of the request they are writing, the same way it picks the form they fill: that of their token, or that of the alias they chose in the widget of a group, with the topic the
   * alias stands for. `None` for whoever is not a customer, and without an alias the group offers now.
   */
  sourceOf(actor: ActorRef, aliasId?: string): Promise<Option<{ readonly productId: string; readonly topicId?: string }>>;
  /** The product of their token, or every active one of their group. `None` for whoever is not a customer. */
  academyOf(actor: ActorRef): Promise<Option<CustomerAcademy>>;
  /** Whether that product is one of them. */
  reads(actor: ActorRef, productId: string): Promise<boolean>;
}
