import type { Option } from '../../../shared/kernel/result.js';
import type { StatusCategory } from '../../../shared/kernel/status-category.js';
import type { StatusCategoryLookup } from '../../application/ports/status-category.lookup.js';

/** The part of the products status directory (token `TICKET_STATUS_DIRECTORY`) this adapter reads: it answers archived statuses too. */
interface StatusCategoryDirectory {
  categoryOf(productId: string, statusId: string): Promise<Option<StatusCategory>>;
}

/** ADR-0114 §1: the category of a status for the status projection, read through `products`, never from its collections. */
export class ProductsStatusCategoryLookup implements StatusCategoryLookup {
  constructor(private readonly statuses: StatusCategoryDirectory) {}

  categoryOf(productId: string, statusId: string): Promise<Option<StatusCategory>> {
    return this.statuses.categoryOf(productId, statusId);
  }
}
