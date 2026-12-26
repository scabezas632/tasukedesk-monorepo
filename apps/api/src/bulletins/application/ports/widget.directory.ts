import type { WidgetRef } from '../../domain/visibility.js';

/** A widget of the organization: an active product, or a product group, whose customers' identity is configured (ADR-0173 §3). */
export interface BulletinWidget extends WidgetRef {
  readonly name: string;
  /** The names of the products it gathers: itself for a product, its members for a group. */
  readonly products: readonly string[];
}

/** Implemented by the products context, over the organization of the work in progress. */
export interface WidgetDirectory {
  widgets(): Promise<readonly BulletinWidget[]>;
}
