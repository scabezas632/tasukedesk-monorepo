import type { TimeInStatusMetrics } from '@tasuke/sdk';
import { problemCode } from './problem';

type Category = TimeInStatusMetrics['categories'][number];
type Figures = Omit<Category, 'category' | 'statuses'>;

/** A status of the report with the name the product's catalog gives it now: `null` for one the catalog no longer holds, which the screen words itself. */
export interface StatusRow extends Figures {
  readonly statusId: string;
  readonly name: string | null;
}

export interface CategoryRow extends Figures {
  readonly category: Category['category'];
  readonly statuses: readonly StatusRow[];
}

/** The fixed order of the categories of a status (ADR-0002); the report never reads time in `CLOSED`. */
const CATEGORY_ORDER: readonly Category['category'][] = ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'];

/**
 * The report as rows (ADR-0114 §6): the API answers ids and figures only, so each status is named here from the product's catalog (`name`). Categories come in their fixed order and only the ones
 * the API sent; the statuses of a category by time, longest first.
 */
export function categoryRows(metrics: TimeInStatusMetrics, name: (id: string | undefined) => string | undefined): CategoryRow[] {
  return [...metrics.categories]
    .sort((a, b) => CATEGORY_ORDER.indexOf(a.category) - CATEGORY_ORDER.indexOf(b.category))
    .map(({ statuses, ...category }) => ({
      ...category,
      statuses: [...statuses].sort((a, b) => b.totalSeconds - a.totalSeconds).map((status) => ({ ...status, name: name(status.statusId) ?? null })),
    }));
}

/** Whether a failed read of the report is the API saying the period holds more tickets than it reads (ADR-0114): a shorter period fits. */
export const isPeriodTooLarge = (error: unknown): boolean => problemCode(error) === 'TIME_IN_STATUS_PERIOD_TOO_LARGE';
