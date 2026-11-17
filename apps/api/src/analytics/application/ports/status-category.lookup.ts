import type { Option } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';

/**
 * What `analytics` asks of `products` about a status (ADR-0114 §1): its category, which is all the status projection keeps of it (golden rule 5). Archived
 * statuses are answered too: a ticket may still be in one. `None` for a status the product does not have, a product without statuses or an id that is not one.
 */
export interface StatusCategoryLookup {
  categoryOf(productId: string, statusId: string): Promise<Option<StatusCategory>>;
}
