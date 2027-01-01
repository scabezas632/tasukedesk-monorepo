import { ProductRole } from './actor-ref.js';
import type { WorkingProductRole } from './actor-ref.js';

/**
 * ADR-0114 decision 12: who reads the time in status report of a product. A setting of its own, independent of the CSAT `reportMinimumRole` (ADR-0089 §3). A
 * product choice, not a security boundary: every role reads the tickets (ADR-0063). Configuration, not personal data. Nobody sets it since the report is a
 * dashboard (ADR-0192 §8).
 */
export interface TimeInStatusReportSettings {
  /** The least role in the product that sees the report; never the read-only VIEWER (ADR-0121 opens only the CSAT report to it). */
  readonly minimumRole: WorkingProductRole;
}

/** A product that never set it (and one stored before ADR-0114) keeps the report to its PRODUCT_ADMIN. */
export const DEFAULT_TIME_IN_STATUS_REPORT_SETTINGS: TimeInStatusReportSettings = Object.freeze({ minimumRole: ProductRole.PRODUCT_ADMIN });
