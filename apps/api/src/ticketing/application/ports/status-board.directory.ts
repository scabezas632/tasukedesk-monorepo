import type { StatusCategory } from '../../../shared/kernel/status-category.js';

/** One status of a product as the board lists it: where it sits (its category) and how it is called, which is all an order by status reads. */
export interface StatusPlace {
  readonly statusId: string;
  readonly productId: string;
  readonly category: StatusCategory;
  readonly name: string;
  readonly archived: boolean;
}

/**
 * ADR-0161 §5: asked of the products context: every status, archived ones included (a ticket may still sit in one), of the products given, with its category and its name,
 * so that the list can order by status in the order of the columns of the board. A port of its own so that `StatusDirectory` stays narrow. A product without statuses, an
 * unknown one and an id that is not one add none.
 */
export interface StatusBoardDirectory {
  statusesOf(productIds: readonly string[]): Promise<readonly StatusPlace[]>;
}
