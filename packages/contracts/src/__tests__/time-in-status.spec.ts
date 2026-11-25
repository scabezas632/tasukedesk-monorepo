import { describe, expect, it } from 'vitest';
import { ticketTimeInStatusSchema, timeInStatusIntervalSchema, timeInStatusMetricsQuerySchema, timeInStatusMetricsSchema, timeInStatusReportSettingsSchema, updateTimeInStatusReportSettingsRequestSchema } from '../index.js';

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

  // ADR-0121: the read-only role is not a minimum role of this report (the ADR covers only the CSAT report).
  it('refuses VIEWER, the read-only role', () => {
    expect(updateTimeInStatusReportSettingsRequestSchema.safeParse({ minimumRole: 'VIEWER' }).success).toBe(false);
    expect(timeInStatusReportSettingsSchema.safeParse({ minimumRole: 'VIEWER' }).success).toBe(false);
  });
});

const TICKET = '00000000-0000-7000-8000-0000000000a1';
const ORIGIN = '00000000-0000-7000-8000-0000000000a2';
const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const STATUS = '00000000-0000-7000-8000-0000000000c1';
const interval = {
  kind: 'STATUS',
  statusId: STATUS,
  statusName: 'In progress',
  statusCategory: 'OPEN',
  enteredAt: '2026-11-16T10:00:00.000Z',
  exitedAt: null,
  seconds: 3600,
  businessSeconds: 3600,
};

describe('the time in status of a ticket (ADR-0114 decisions 5, 9 and 14)', () => {
  it('reads a measured ticket with its intervals, its totals and no origin', () => {
    const view = {
      ticketId: TICKET,
      measurement: 'MEASURED',
      intervals: [interval],
      totals: [{ statusId: STATUS, statusName: 'In progress', statusCategory: 'OPEN', seconds: 3600, businessSeconds: 3600 }],
      origin: null,
    };
    expect(ticketTimeInStatusSchema.parse(view)).toEqual(view);
  });

  it('reads the system intervals with no status and no category, and an interval nothing measures', () => {
    const triage = { ...interval, kind: 'TRIAGE', statusId: null, statusName: null, statusCategory: null, businessSeconds: null };
    const closed = { ...interval, statusCategory: 'CLOSED', seconds: null, businessSeconds: null };
    expect(timeInStatusIntervalSchema.parse(triage)).toEqual(triage);
    expect(timeInStatusIntervalSchema.parse(closed)).toEqual(closed);
  });

  it('reads the origin section of a moved ticket: number, product and intervals', () => {
    const origin = { kind: 'MOVE', ticketId: ORIGIN, number: 'ONB-7', productId: PRODUCT, productName: 'Onboarding', intervals: [{ ...interval, exitedAt: '2026-11-16T11:00:00.000Z' }] };
    const view = { ticketId: TICKET, measurement: 'MEASURED', intervals: [], totals: [], origin };
    expect(ticketTimeInStatusSchema.parse(view)).toEqual(view);
  });

  it.each(['PENDING', 'IMPORTED'])('reads a %s ticket with nothing measured', (measurement) => {
    const view = { ticketId: TICKET, measurement, intervals: [], totals: [], origin: null };
    expect(ticketTimeInStatusSchema.parse(view)).toEqual(view);
  });

  it('refuses a negative duration, an unknown kind or measurement, and an instant that is not one', () => {
    expect(timeInStatusIntervalSchema.safeParse({ ...interval, seconds: -1 }).success).toBe(false);
    expect(timeInStatusIntervalSchema.safeParse({ ...interval, kind: 'ARCHIVED' }).success).toBe(false);
    expect(timeInStatusIntervalSchema.safeParse({ ...interval, enteredAt: 'yesterday' }).success).toBe(false);
    expect(ticketTimeInStatusSchema.safeParse({ ticketId: TICKET, measurement: 'UNKNOWN', intervals: [], totals: [], origin: null }).success).toBe(false);
  });

  it('refuses any field an interval or the origin section does not list: no message, subject or contact data can ride along (golden rule 7)', () => {
    expect(timeInStatusIntervalSchema.safeParse({ ...interval, assigneeId: TICKET }).success).toBe(false);
    const origin = { kind: 'MOVE', ticketId: ORIGIN, number: 'ONB-7', productId: PRODUCT, productName: null, intervals: [] };
    const base = { ticketId: TICKET, measurement: 'MEASURED', intervals: [], totals: [], origin };
    expect(ticketTimeInStatusSchema.safeParse(base).success).toBe(true);
    for (const extra of ['subject', 'contactEmail', 'assigneeId', 'teamId', 'excerpt']) {
      expect(ticketTimeInStatusSchema.safeParse({ ...base, origin: { ...origin, [extra]: 'x' } }).success).toBe(false);
    }
    expect(ticketTimeInStatusSchema.safeParse({ ...base, origin: { ...origin, origin: null } }).success).toBe(false);
  });
});

describe('the report of the time in each status of a product (ADR-0114)', () => {
  const figures = { ticketCount: 2, totalSeconds: 25_200, averageSeconds: 12_600, totalBusinessSeconds: 25_200, averageBusinessSeconds: 12_600 };
  const report = { from: '2026-11-01T00:00:00.000Z', to: '2026-11-16T00:00:00.000Z', categories: [{ category: 'OPEN', ...figures, statuses: [{ statusId: STATUS, ...figures }] }] };

  it('takes the same period as the other reports: from before to, at most 366 days', () => {
    expect(timeInStatusMetricsQuerySchema.safeParse({ from: '2026-11-01T00:00:00.000Z', to: '2026-11-16T00:00:00.000Z' }).success).toBe(true);
    expect(timeInStatusMetricsQuerySchema.safeParse({ from: '2026-11-16T00:00:00.000Z', to: '2026-11-01T00:00:00.000Z' }).success).toBe(false);
    expect(timeInStatusMetricsQuerySchema.safeParse({ from: '2025-01-01T00:00:00.000Z', to: '2026-11-16T00:00:00.000Z' }).success).toBe(false);
    expect(timeInStatusMetricsQuerySchema.safeParse({ from: '2026-11-01', to: '2026-11-16' }).success).toBe(false);
  });

  it('filters by an optional group id and alias id (ADR-0116 §15)', () => {
    const period = { from: '2026-11-01T00:00:00.000Z', to: '2026-11-16T00:00:00.000Z' };
    const group = '00000000-0000-7000-8000-000000000008';
    expect(timeInStatusMetricsQuerySchema.parse({ ...period, groupId: group, aliasId: group })).toEqual({ ...period, groupId: group, aliasId: group });
    expect(timeInStatusMetricsQuerySchema.safeParse({ ...period, groupId: 'Mesa de Ayuda' }).success).toBe(false);
    expect(timeInStatusMetricsQuerySchema.safeParse({ ...period, aliasId: 'Nueva Obra' }).success).toBe(false);
  });

  it('reads the categories with their statuses, ids and figures only', () => {
    expect(timeInStatusMetricsSchema.parse(report)).toEqual(report);
    expect(timeInStatusMetricsSchema.parse({ ...report, categories: [] }).categories).toEqual([]);
  });

  it('refuses a status name, a category that does not exist and any field the report does not list', () => {
    const [category] = report.categories as [(typeof report.categories)[number]];
    expect(timeInStatusMetricsSchema.safeParse({ ...report, categories: [{ ...category, statuses: [{ statusId: STATUS, statusName: 'In progress', ...figures }] }] }).success).toBe(false);
    expect(timeInStatusMetricsSchema.safeParse({ ...report, categories: [{ ...category, category: 'TRIAGE' }] }).success).toBe(false);
    expect(timeInStatusMetricsSchema.safeParse({ ...report, ticketIds: [TICKET] }).success).toBe(false);
    expect(timeInStatusMetricsSchema.safeParse({ ...report, categories: [{ ...category, totalSeconds: -1 }] }).success).toBe(false);
  });
});
