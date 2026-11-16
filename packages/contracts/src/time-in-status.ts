import { z } from 'zod';

/** The roles of a product an agent can hold (ADR-0038); the report is read by this one and every higher role. */
const minimumRole = z.enum(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);

/**
 * `GET /v1/products/:productId/time-in-status-report` (ADR-0114 decision 12): the least role in the product that sees the time in status report. A setting of its
 * own, independent of the CSAT `reportMinimumRole`; `PRODUCT_ADMIN` until a PRODUCT_ADMIN changes it. Configuration, not personal data.
 */
export const timeInStatusReportSettingsSchema = z.strictObject({ minimumRole }).meta({ id: 'TimeInStatusReportSettings' });
export type TimeInStatusReportSettings = z.infer<typeof timeInStatusReportSettingsSchema>;

/** `PUT /v1/products/:productId/time-in-status-report`: the PRODUCT_ADMIN sets the role. STRICT. The same role writes nothing. */
export const updateTimeInStatusReportSettingsRequestSchema = z.strictObject({ minimumRole }).meta({ id: 'UpdateTimeInStatusReportSettingsRequest' });
export type UpdateTimeInStatusReportSettingsRequest = z.infer<typeof updateTimeInStatusReportSettingsRequestSchema>;
