import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { StatusBoardDirectory, StatusPlace } from '../../ticketing/application/ports/status-board.directory.js';
import type { StatusCatalogRepository } from '../domain/status-catalog.repository.js';

/** The token the products module provides `ProductsStatusBoardDirectory` under, for the ticket list's order by status (ADR-0161 §5). */
export const TICKET_STATUS_BOARD_DIRECTORY = Symbol('TicketStatusBoardDirectory');

/**
 * Implements the ticketing port `StatusBoardDirectory`: every status of each product's catalog, archived ones included, with its category and name. The order by status
 * of the ticket list puts them in the order of the columns of the board (category, active by name, archived by name); this only says what there is.
 */
export class ProductsStatusBoardDirectory implements StatusBoardDirectory {
  constructor(private readonly catalogs: StatusCatalogRepository) {}

  async statusesOf(productIds: readonly string[]): Promise<readonly StatusPlace[]> {
    const products = [...new Set(productIds.flatMap((id) => canonicalUuid(id) ?? []))];
    const catalogs = await Promise.all(products.map(async (productId) => [productId, await this.catalogs.findByProduct(productId)] as const));
    return catalogs.flatMap(([productId, catalog]) =>
      catalog.isNone() ? [] : catalog.unwrap().toSnapshot().statuses.map((status): StatusPlace => ({ statusId: status.id, productId, category: status.category, name: status.name, archived: status.archived })),
    );
  }
}
