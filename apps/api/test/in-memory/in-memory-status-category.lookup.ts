import type { StatusCategoryLookup } from '../../src/analytics/application/ports/status-category.lookup.js';
import { None, Some, type Option } from '../../src/shared/kernel/result.js';
import type { StatusCategory } from '../../src/shared/kernel/status-category.js';

/** Categories of statuses per product, set by the test. A status that was never set is unknown. */
export class InMemoryStatusCategoryLookup implements StatusCategoryLookup {
  private readonly categories = new Map<string, StatusCategory>();

  set(productId: string, statusId: string, category: StatusCategory): void {
    this.categories.set(`${productId}|${statusId}`, category);
  }

  categoryOf(productId: string, statusId: string): Promise<Option<StatusCategory>> {
    const category = this.categories.get(`${productId}|${statusId}`);
    return Promise.resolve(category === undefined ? None : Some(category));
  }
}
