import { productSlaSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { fromBinary, toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

const NINE_TO_SIX = [{ start: '09:00', end: '18:00' }];
const CLOSED: { start: string; end: string }[] = [];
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
const SEEDED = {
  enabled: true,
  pauseOnHold: false,
  measureFirstResponse: true,
  unmeasuredTakeTeamIds: [],
  calendar: { timeZone: 'America/Santiago', weeklySchedule: { MONDAY: NINE_TO_SIX, TUESDAY: NINE_TO_SIX, WEDNESDAY: NINE_TO_SIX, THURSDAY: NINE_TO_SIX, FRIDAY: NINE_TO_SIX, SATURDAY: CLOSED, SUNDAY: CLOSED }, holidays: [] },
  customerTargets,
  defaultLevelTargets: levelTargets,
  levelTargets: [],
};
const UPDATE = {
  enabled: true,
  pauseOnHold: true,
  calendar: { timeZone: 'Europe/Madrid', weeklySchedule: { MONDAY: [{ start: '14:00', end: '18:00' }, { start: '08:00', end: '12:00' }] }, holidays: ['2026-12-25', '2026-01-01'] },
  customerTargets: { ...customerTargets, URGENT: { firstResponseMinutes: 30, resolutionMinutes: 240 } },
  defaultLevelTargets: levelTargets,
  levelTargets: [{ level: 2, targets: { ...levelTargets, LOW: { takeMinutes: 600, resolveMinutes: 2400 } } }],
};

/** The SLA of a product through the real app (ADR-0058): read by the agents of the product, set by its PRODUCT_ADMIN, audited without its content. */
describe('products through the app: /v1/products/:productId/sla', () => {
  const world = configurationWorld();
  const { w } = world;
  const read = (who: Headers, id: string) => w.as(w.http.get(`/v1/products/${id}/sla`), who);
  const update = (who: Headers, id: string, body: unknown) => w.as(w.http.put(`/v1/products/${id}/sla`), who).send(body as object);

  it('is born on with the defaults in the zone of its creator; the PRODUCT_ADMIN replaces it, normalized, and the change is audited with the id only', async () => {
    expect(productSlaSchema.parse((await read(w.agent(w.ada), w.productA).expect(200)).body)).toEqual(SEEDED);

    await update(await world.productAdminOf(w.productA), w.productA, UPDATE).expect(204);

    expect((await read(w.agent(w.ada), w.productA).expect(200)).body).toEqual({
      ...UPDATE,
      measureFirstResponse: true, // ADR-0135 §1: a PUT without the switch reads as on
      unmeasuredTakeTeamIds: [], // ADR-0136 §5: and without the teams, as none
      calendar: {
        timeZone: 'Europe/Madrid',
        weeklySchedule: { MONDAY: [{ start: '08:00', end: '12:00' }, { start: '14:00', end: '18:00' }], TUESDAY: [], WEDNESDAY: [], THURSDAY: [], FRIDAY: [], SATURDAY: [], SUNDAY: [] },
        holidays: ['2026-01-01', '2026-12-25'],
      },
    });
    await w.dispatcher.drain();
    const entries = (await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType === 'products.sla-configured');
    expect(entries.map((e) => e.facts)).toEqual([{ productId: w.productA }]);
    expect(JSON.stringify(await w.connection.collection('outbox').find().toArray())).not.toContain('Europe/Madrid');
  });

  it('stops measuring the first response when the PRODUCT_ADMIN turns the switch off, and reads it back (ADR-0135 §1)', async () => {
    await update(await world.productAdminOf(w.productA), w.productA, { ...UPDATE, measureFirstResponse: false }).expect(204);

    expect(productSlaSchema.parse((await read(w.agent(w.ada), w.productA).expect(200)).body)).toMatchObject({ measureFirstResponse: false, customerTargets: UPDATE.customerTargets });
  });

  /** The id of a team by its name, read from the store (the world keeps only the help desks). */
  const teamNamed = async (name: string): Promise<string> => fromBinary((await w.connection.collection('teams').findOne({ name }))?.['_id'] as never);

  it('turns the time to take off for one escalated team and reads it back, the take targets kept (ADR-0136 §5)', async () => {
    const billing = await teamNamed('Facturación');
    const admin = await world.productAdminOf(w.productA);
    await update(admin, w.productA, { ...UPDATE, unmeasuredTakeTeamIds: [billing] }).expect(204);
    expect(productSlaSchema.parse((await read(w.agent(w.ada), w.productA).expect(200)).body)).toMatchObject({ unmeasuredTakeTeamIds: [billing], defaultLevelTargets: levelTargets, levelTargets: UPDATE.levelTargets });
    await w.dispatcher.drain();
    expect((await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType === 'products.sla-configured')).toHaveLength(1); // the list alone is a change, and schedules the walk
    await update(admin, w.productA, UPDATE).expect(204); // a PUT without the list turns it back on
    expect((await read(w.agent(w.ada), w.productA).expect(200)).body).toMatchObject({ unmeasuredTakeTeamIds: [] });
  });

  it('refuses the help desk of the product and a team of another product as INVALID_SLA_SETTINGS, and drops an id that is no team (ADR-0136 §5)', async () => {
    const billing = await teamNamed('Facturación');
    const admin = await world.productAdminOf(w.productA);
    for (const id of [w.helpDeskA, fromBinary((await w.connection.collection('teams').findOne({ productId: toBinary(w.productB), level: 1 }))?.['_id'] as never)]) {
      const res = await update(admin, w.productA, { ...UPDATE, unmeasuredTakeTeamIds: [billing, id] }).expect(422);
      expect(w.problem(res)).toMatchObject({ code: 'INVALID_SLA_SETTINGS', field: 'unmeasuredTakeTeamIds', reason: 'INVALID_TEAM' });
      expect(JSON.stringify(res.body)).not.toContain(id);
    }
    await update(admin, w.productA, { ...UPDATE, unmeasuredTakeTeamIds: [billing, '00000000-0000-7000-8000-0000000000ee'] }).expect(204);
    expect((await read(w.agent(w.ada), w.productA).expect(200)).body).toMatchObject({ unmeasuredTakeTeamIds: [billing] });
  });

  it('is the PRODUCT_ADMIN\'s to change: an AGENT and a SUPERVISOR get a 403 and nothing changes', async () => {
    for (const who of [w.ada, w.sam]) expect(w.problem(await update(w.agent(who), w.productA, UPDATE).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(await w.connection.collection('products').findOne({ _id: toBinary(w.productA) })).toMatchObject({ sla: { pauseOnHold: false, calendar: { timeZone: 'America/Santiago' } } });
  });

  it.each([
    ['overlapping intervals', { ...UPDATE, calendar: { ...UPDATE.calendar, weeklySchedule: { MONDAY: [{ start: '09:00', end: '13:00' }, { start: '12:00', end: '18:00' }] } } }, 'INVALID_SLA_SETTINGS', 'Invalid SLA settings: calendar (OVERLAPPING_INTERVALS)', { field: 'calendar', reason: 'OVERLAPPING_INTERVALS' }],
    ['an unknown zone', { ...UPDATE, calendar: { ...UPDATE.calendar, timeZone: 'Nowhere/City' } }, 'INVALID_SLA_SETTINGS', 'Invalid SLA settings: calendar (UNKNOWN_TIME_ZONE)', { field: 'calendar', reason: 'UNKNOWN_TIME_ZONE' }],
    ['a fixed offset instead of an IANA zone', { ...UPDATE, calendar: { ...UPDATE.calendar, timeZone: '+03:00' } }, 'INVALID_SLA_SETTINGS', 'Invalid SLA settings: calendar (UNKNOWN_TIME_ZONE)', { field: 'calendar', reason: 'UNKNOWN_TIME_ZONE' }],
    ['one level twice', { ...UPDATE, levelTargets: [...UPDATE.levelTargets, ...UPDATE.levelTargets] }, 'INVALID_SLA_SETTINGS', 'Invalid SLA settings: levelTargets (DUPLICATE_LEVEL)', { field: 'levelTargets', reason: 'DUPLICATE_LEVEL' }],
    ['a target of zero minutes', { ...UPDATE, customerTargets: { ...customerTargets, LOW: { firstResponseMinutes: 0, resolutionMinutes: 10 } } }, 'VALIDATION_FAILED', null, null],
    ['a field the setting does not have', { ...UPDATE, owner: 'Ada' }, 'VALIDATION_FAILED', null, null],
    ['a first-response switch that is not a boolean', { ...UPDATE, measureFirstResponse: 'no' }, 'VALIDATION_FAILED', null, null],
    ['a team without a take clock that is not an id', { ...UPDATE, unmeasuredTakeTeamIds: ['all'] }, 'VALIDATION_FAILED', null, null],
  ])('refuses %s with a 422, never repeating the value', async (_, body, code, detail, members) => {
    const res = await update(await world.productAdminOf(w.productA), w.productA, body).expect(422);
    expect(w.problem(res).code).toBe(code);
    if (detail !== null) expect(w.problem(res).detail).toBe(detail);
    // The field and the kind of problem also travel as structured members, so a client never parses `detail` (ADR-0014); a validation failure has none.
    if (members === null) {
      expect(w.problem(res)).not.toHaveProperty('field');
      expect(w.problem(res)).not.toHaveProperty('reason');
    } else {
      expect(w.problem(res)).toMatchObject(members);
    }
    expect(JSON.stringify(res.body)).not.toContain('Nowhere');
  });

  it('tells an agent of another product that they may not read it, and refuses a customer token or no credentials at the door', async () => {
    expect(w.problem(await read(w.agent(w.bob), w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    await read(await w.customer(), w.productA).expect(401);
    await w.http.put(`/v1/products/${w.productA}/sla`).send(UPDATE).expect(401);
  });
});
