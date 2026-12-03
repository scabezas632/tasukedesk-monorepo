import { describe, expect, it } from 'vitest';
import { MAX_SLA_LEVEL_ROWS, MAX_SLA_TARGET_MINUTES, assignCompanySlaPolicyRequestSchema, createSlaPolicyRequestSchema, productSlaSchema, setDefaultSlaPolicyRequestSchema, slaPolicySchema, updateProductSlaRequestSchema, updateSlaPolicyRequestSchema } from '../index.js';

const NINE_TO_SIX = [{ start: '09:00', end: '18:00' }];
const customerTargets = {
  URGENT: { firstResponseMinutes: 60, resolutionMinutes: 480 },
  HIGH: { firstResponseMinutes: 240, resolutionMinutes: 1080 },
  NORMAL: { firstResponseMinutes: 480, resolutionMinutes: 1620 },
  LOW: { firstResponseMinutes: 1080, resolutionMinutes: 2700 },
};
const levelTargets = {
  URGENT: { takeMinutes: 30, resolveMinutes: 240 },
  HIGH: { takeMinutes: 120, resolveMinutes: 540 },
  NORMAL: { takeMinutes: 240, resolveMinutes: 1080 },
  LOW: { takeMinutes: 540, resolveMinutes: 2160 },
};
const request = {
  enabled: true,
  pauseOnHold: false,
  measureFirstResponse: true,
  unmeasuredTakeTeamIds: ['00000000-0000-7000-8000-0000000000a2'],
  calendar: { timeZone: 'America/Santiago', weeklySchedule: { MONDAY: NINE_TO_SIX, FRIDAY: NINE_TO_SIX }, holidays: ['2026-12-25'] },
  customerTargets,
  defaultLevelTargets: levelTargets,
  levelTargets: [{ level: 3, targets: levelTargets }],
};
const withTarget = (minutes: unknown) => ({ ...request, customerTargets: { ...customerTargets, HIGH: { firstResponseMinutes: minutes, resolutionMinutes: 1080 } } });

describe('updateProductSlaRequestSchema (PUT /v1/products/:productId/sla, ADR-0058)', () => {
  it('takes the whole SLA, a weekday left out being closed', () => {
    expect(updateProductSlaRequestSchema.parse(request)).toEqual(request);
  });

  it('takes the first-response switch as optional and reads a request without it as on (ADR-0135 §1)', () => {
    const without: Partial<typeof request> = { ...request };
    delete without.measureFirstResponse;
    expect(updateProductSlaRequestSchema.parse(without).measureFirstResponse).toBe(true);
    expect(updateProductSlaRequestSchema.parse({ ...request, measureFirstResponse: false }).measureFirstResponse).toBe(false);
    expect(updateProductSlaRequestSchema.safeParse({ ...request, measureFirstResponse: 'no' }).success).toBe(false);
  });

  it('takes the teams without a take clock as optional, empty when left out, and only team ids (ADR-0136 §5)', () => {
    const without: Partial<typeof request> = { ...request };
    delete without.unmeasuredTakeTeamIds;
    expect(updateProductSlaRequestSchema.parse(without).unmeasuredTakeTeamIds).toEqual([]);
    expect(updateProductSlaRequestSchema.parse(request).unmeasuredTakeTeamIds).toEqual(request.unmeasuredTakeTeamIds);
    expect(updateProductSlaRequestSchema.safeParse({ ...request, unmeasuredTakeTeamIds: ['not-an-id'] }).success).toBe(false);
    expect(updateProductSlaRequestSchema.safeParse({ ...request, unmeasuredTakeTeamIds: 'all' }).success).toBe(false);
  });

  it.each([
    ['a target of zero minutes', withTarget(0)],
    ['a fraction of a minute', withTarget(1.5)],
    ['a target over a year of minutes', withTarget(MAX_SLA_TARGET_MINUTES + 1)],
    ['a target as text', withTarget('60')],
    ['a missing priority', { ...request, customerTargets: { URGENT: customerTargets.URGENT, HIGH: customerTargets.HIGH, NORMAL: customerTargets.NORMAL } }],
    ['a priority that does not exist', { ...request, customerTargets: { ...customerTargets, CRITICAL: customerTargets.URGENT } }],
    ['a row for the help desk level', { ...request, levelTargets: [{ level: 1, targets: levelTargets }] }],
    ['too many level rows', { ...request, levelTargets: Array.from({ length: MAX_SLA_LEVEL_ROWS + 1 }, (_, i) => ({ level: i + 2, targets: levelTargets })) }],
    ['a time that is not HH:MM', { ...request, calendar: { ...request.calendar, weeklySchedule: { MONDAY: [{ start: '9am', end: '18:00' }] } } }],
    ['a weekday that does not exist', { ...request, calendar: { ...request.calendar, weeklySchedule: { FUNDAY: NINE_TO_SIX } } }],
    ['a holiday that is not a date', { ...request, calendar: { ...request.calendar, holidays: ['25/12/2026'] } }],
    ['no zone', { ...request, calendar: { ...request.calendar, timeZone: '' } }],
    ['a field the setting does not have', { ...request, slaName: 'Gold' }],
  ])('refuses %s', (_, body) => {
    expect(updateProductSlaRequestSchema.safeParse(body).success).toBe(false);
  });
});

describe('productSlaSchema (GET /v1/products/:productId/sla)', () => {
  it('answers every weekday and drops what it does not declare', () => {
    const week = { MONDAY: NINE_TO_SIX, TUESDAY: [], WEDNESDAY: [], THURSDAY: [], FRIDAY: NINE_TO_SIX, SATURDAY: [], SUNDAY: [] };
    const sla = { ...request, calendar: { ...request.calendar, weeklySchedule: week } };
    expect(productSlaSchema.parse({ ...sla, internal: 'x' })).toEqual(sla);
    expect(productSlaSchema.safeParse(request).success).toBe(false); // a weekday is missing
  });

  it('always answers the first-response switch (ADR-0135 §1)', () => {
    const week = { MONDAY: NINE_TO_SIX, TUESDAY: [], WEDNESDAY: [], THURSDAY: [], FRIDAY: NINE_TO_SIX, SATURDAY: [], SUNDAY: [] };
    const sla = { ...request, measureFirstResponse: false, calendar: { ...request.calendar, weeklySchedule: week } };
    expect(productSlaSchema.parse(sla).measureFirstResponse).toBe(false);
    const without: Partial<typeof sla> = { ...sla };
    delete without.measureFirstResponse;
    expect(productSlaSchema.safeParse(without).success).toBe(false);
  });
});

describe('productSlaSchema: the teams without a take clock (ADR-0136 §5)', () => {
  it('always answers them, an empty list when none', () => {
    const week = { MONDAY: NINE_TO_SIX, TUESDAY: [], WEDNESDAY: [], THURSDAY: [], FRIDAY: NINE_TO_SIX, SATURDAY: [], SUNDAY: [] };
    const sla = { ...request, calendar: { ...request.calendar, weeklySchedule: week } };
    expect(productSlaSchema.parse(sla).unmeasuredTakeTeamIds).toEqual(request.unmeasuredTakeTeamIds);
    expect(productSlaSchema.parse({ ...sla, unmeasuredTakeTeamIds: [] }).unmeasuredTakeTeamIds).toEqual([]);
    const without: Partial<typeof sla> = { ...sla };
    delete without.unmeasuredTakeTeamIds;
    expect(productSlaSchema.safeParse(without).success).toBe(false);
  });
});

describe('the SLA policy contracts (ADR-0060)', () => {
  const policy = { name: 'Premium', customerTargets, defaultLevelTargets: levelTargets, levelTargets: [{ level: 3, targets: levelTargets }] };

  it('takes the name and the whole targets of a policy, and refuses a key it does not declare', () => {
    expect(createSlaPolicyRequestSchema.parse(policy)).toEqual(policy);
    expect(updateSlaPolicyRequestSchema.parse(policy)).toEqual(policy);
    expect(createSlaPolicyRequestSchema.safeParse({ ...policy, isDefault: true }).success).toBe(false);
    expect(createSlaPolicyRequestSchema.safeParse({ ...policy, name: '' }).success).toBe(false);
    expect(createSlaPolicyRequestSchema.safeParse({ ...policy, customerTargets: { ...customerTargets, LOW: undefined } }).success).toBe(false);
  });

  it('assigns a policy to a company or clears it with null', () => {
    expect(assignCompanySlaPolicyRequestSchema.parse({ policyId: null })).toEqual({ policyId: null });
    expect(assignCompanySlaPolicyRequestSchema.safeParse({}).success).toBe(false);
    expect(setDefaultSlaPolicyRequestSchema.safeParse({ policyId: null }).success).toBe(false);
  });

  it('answers a policy without any key it does not declare', () => {
    const read = slaPolicySchema.parse({ id: 'p', isDefault: true, ...policy, tenantId: 't' });
    expect(Object.keys(read).sort()).toEqual(['customerTargets', 'defaultLevelTargets', 'id', 'isDefault', 'levelTargets', 'name']);
  });
});
