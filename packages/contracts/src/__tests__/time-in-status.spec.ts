import { describe, expect, it } from 'vitest';
import { timeInStatusReportSettingsSchema, updateTimeInStatusReportSettingsRequestSchema } from '../index.js';

describe('the minimum role of the time in status report of a product (ADR-0114 decision 12)', () => {
  it.each(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'])('reads and takes %s', (minimumRole) => {
    expect(timeInStatusReportSettingsSchema.parse({ minimumRole })).toEqual({ minimumRole });
    expect(updateTimeInStatusReportSettingsRequestSchema.parse({ minimumRole })).toEqual({ minimumRole });
  });

  it('refuses a role that does not exist, no role and a field the setting does not have', () => {
    expect(updateTimeInStatusReportSettingsRequestSchema.safeParse({ minimumRole: 'OWNER' }).success).toBe(false);
    expect(updateTimeInStatusReportSettingsRequestSchema.safeParse({}).success).toBe(false);
    expect(updateTimeInStatusReportSettingsRequestSchema.safeParse({ minimumRole: 'AGENT', name: 'x' }).success).toBe(false);
    expect(timeInStatusReportSettingsSchema.safeParse({ minimumRole: 'OWNER' }).success).toBe(false);
  });
});
