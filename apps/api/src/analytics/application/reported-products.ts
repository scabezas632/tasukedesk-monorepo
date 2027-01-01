import type { ReportScope } from '../domain/report-card.js';

/** What a card is computed over: the product of its dashboard, or the list of a dashboard of the organization (ADR-0192 §8). */
export interface ReportedProducts {
  readonly scope: ReportScope;
  /** Never empty. The days of the report are in the time zone of the first one. */
  readonly productIds: readonly string[];
}

export const oneProduct = (productId: string): ReportedProducts => ({ scope: 'PRODUCT', productIds: [productId] });
export const severalProducts = (productIds: readonly string[]): ReportedProducts => ({ scope: 'ORGANIZATION', productIds });
