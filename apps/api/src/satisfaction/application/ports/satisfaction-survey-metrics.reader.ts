import type { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';

export interface SatisfactionSurveyMetricsRow {
  readonly productId: string;
  readonly scale: SatisfactionScale;
  readonly rating: number | null;
  readonly sentAt: Date | null;
  readonly ratedAt: Date | null;
  readonly reasonIds: readonly string[];
  readonly reasons: readonly { readonly id: string; readonly text: string }[];
}

export interface SatisfactionSurveyMetricsReader {
  listRowsForProduct(productId: string): Promise<readonly SatisfactionSurveyMetricsRow[]>;
}
