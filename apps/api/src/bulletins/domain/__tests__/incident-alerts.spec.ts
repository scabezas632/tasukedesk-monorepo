import { describe, expect, it } from 'vitest';
import { beginsToFail, discardsAt, incidentOf, joinedAlerts, recoveredSince, servicesOf, withFiring, withIgnored, withRecovery } from '../incident-alerts.js';
import type { OpenIncident } from '../incident-alerts.js';
import type { MonitoredServiceSnapshot } from '../monitored-service.js';
import { MAX_ALERT_SERVICES } from '../monitoring-alert.js';
import type { Firing } from '../monitoring-alert.js';

const [NEW_RELIC, GRAFANA] = ['019a0000-0000-7000-8000-0000000000a1', '019a0000-0000-7000-8000-0000000000a2'];
const START = new Date('2026-12-27T09:12:00.000Z');
const after = (minutes: number) => new Date(START.getTime() + minutes * 60_000);
const firing = (services: readonly string[], minutes = 0, connectionId = NEW_RELIC): Firing => ({ connectionId, alert: { hash: 'a1'.repeat(32), shown: 'issue-1' }, services, at: after(minutes) });

describe('what is known of the alerts of an incident (ADR-0173 §6)', () => {
  const one = withFiring(null, firing(['auth-api']), 'NEW');

  it('begins with the first one', () => {
    expect(one).toEqual({ connectionIds: [NEW_RELIC], services: [{ name: 'auth-api', since: START }], total: 1, active: 1, firstFiredAt: START, lastRecoveredAt: null, ignored: [] });
  });

  it('adds another with what it brings: its connection and its services, each since its first alert', () => {
    const two = withFiring(one, firing(['Auth-API', 'sessions'], 5, GRAFANA), 'NEW');
    expect(two).toEqual({ ...one, connectionIds: [NEW_RELIC, GRAFANA], services: [{ name: 'auth-api', since: START }, { name: 'sessions', since: after(5) }], total: 2, active: 2 });
    expect(withFiring(two, firing(['sessions'], 9, GRAFANA), 'ACTIVE')).toEqual(two); // one that is repeated adds nothing it already brought
  });

  it('counts the active ones: one that recovers, and one that fires again after it did', () => {
    const calm = withRecovery(one, after(8));
    expect(calm).toEqual({ ...one, active: 0, lastRecoveredAt: after(8) });
    expect(withFiring(calm, firing(['auth-api'], 20), 'RECOVERED')).toEqual({ ...one, active: 1, lastRecoveredAt: after(8) });
    expect([one, calm].map(recoveredSince)).toEqual([null, after(8)]);
    expect([one, calm].map(discardsAt)).toEqual([null, after(8 + 24 * 60)]);
  });

  it('remembers the components that a person said it does not affect, whatever its alerts do later', () => {
    const [login, onsite] = ['019a0000-0000-7000-8000-0000000000c1', '019a0000-0000-7000-8000-0000000000c2'];
    const left = withIgnored(withIgnored(one, [onsite]), [login, onsite]);
    expect(left).toEqual({ ...one, ignored: [onsite, login] });
    expect(withFiring(withRecovery(left, after(8)), firing(['auth-api'], 20), 'RECOVERED').ignored).toEqual([onsite, login]);
  });

  it('names a service once, since the first time it was named and in that order, whatever its case', () => {
    const named = [{ name: 'sessions', since: after(5) }, { name: 'Auth-API', since: after(9) }, { name: 'reports', since: START }, { name: 'auth-api', since: START }];
    expect(servicesOf(named)).toEqual([{ name: 'auth-api', since: START }, { name: 'reports', since: START }, { name: 'sessions', since: after(5) }]);
  });

  it('keeps the first services when they never end', () => {
    const many = Array.from({ length: MAX_ALERT_SERVICES + 50 }, (_, i) => `service-${i}`);
    expect(withFiring(one, firing(many, 1), 'NEW').services.map(({ name }) => name)).toEqual(['auth-api', ...many.slice(0, MAX_ALERT_SERVICES - 1)]);
  });

  // Somebody says that several incidents are one. What was left out of one that goes was said of another incident: whoever looks at the one that stays is asked.
  it('is all of it once they are one, and what one of them names is part of it, though the one that stays had left it out', () => {
    const [login, onsite, billing, reports] = ['c1', 'c2', 'c3', 'c4'];
    const older = withRecovery(withFiring(null, firing(['sessions', 'AUTH-API'], -10, GRAFANA), 'NEW'), after(3));
    const joined = joinedAlerts({ componentIds: [login], alerts: withIgnored(one, [onsite, billing]) }, [
      { componentIds: [], alerts: null },
      { componentIds: [onsite], alerts: withIgnored(older, [login, reports]) },
    ], []);
    expect(joined).toEqual({
      ...{ connectionIds: [NEW_RELIC, GRAFANA], services: [{ name: 'AUTH-API', since: after(-10) }, { name: 'sessions', since: after(-10) }], total: 2, active: 1 },
      ...{ firstFiredAt: after(-10), lastRecoveredAt: after(3), ignored: [billing] },
    });
    expect([joinedAlerts({ componentIds: [], alerts: null }, [{ componentIds: [], alerts: withIgnored(one, [reports]) }], []), joinedAlerts({ componentIds: [login], alerts: null }, [], [])]).toEqual([one, null]);
  });

  // A draft that somebody saved names no more than they chose: what a later alert of it brings waits there for a person to decide.
  it('leaves to be decided what one that goes had not decided, though the one that stays had left it out, unless both did', () => {
    const [login, onsite, billing, reports] = ['c1', 'c2', 'c3', 'c4'];
    const affects = (name: string, ...componentIds: string[]): MonitoredServiceSnapshot => ({ id: name, name, componentIds, createdAt: START, version: 1 });
    const table = [affects('AUTH-api', login, onsite), affects('sessions', billing), affects('reports', reports)];
    const stays = { componentIds: [], alerts: withIgnored(one, [login, onsite, billing, reports]) };
    const gone = (services: readonly string[], ...ignored: string[]) => ({ componentIds: [], alerts: withIgnored(withFiring(null, firing(services), 'NEW'), ignored) });
    const left = (...drafts: ReturnType<typeof gone>[]) => joinedAlerts(stays, drafts, table)?.ignored;
    expect(left(gone(['auth-api']))).toEqual([billing, reports]);
    expect(left(gone(['auth-api'], login), gone(['Sessions', 'unknown']))).toEqual([login, reports]);
    expect(left(gone(['auth-api', 'sessions', 'reports'], login, onsite, billing, reports))).toEqual([login, onsite, billing, reports]);
    expect(left(gone(['auth-api'], login), gone(['auth-api'], onsite))).toEqual([billing, reports]);
  });

  it('recovered when the last of them did, and names no more services than one', () => {
    const many = (from: string, minutes: number) => withFiring(null, firing(Array.from({ length: MAX_ALERT_SERVICES }, (_, i) => `${from}-${i}`), minutes), 'NEW');
    const [first, second] = [withRecovery(many('b', 0), after(30)), withRecovery(many('a', 1), after(20))];
    const joined = joinedAlerts({ componentIds: [], alerts: second }, [{ componentIds: [], alerts: first }], []);
    expect([joined?.services.map(({ name }) => name).toSorted(), joined?.lastRecoveredAt]).toEqual([first.services.map(({ name }) => name).toSorted(), after(30)]);
  });

  // Whoever publishes was told of it already: a tool that repeats itself, or an alert that comes and goes, does not wake anybody again.
  it('begins to fail with its first alert, and again after an hour of calm', () => {
    const calm = withRecovery(one, after(8));
    expect([beginsToFail(null, START), beginsToFail(one, after(90)), beginsToFail(calm, after(67)), beginsToFail(calm, after(68))]).toEqual([true, false, false, true]);
  });
});

describe('the incident an alert is of (ADR-0173 §6)', () => {
  const [SIGN_IN, ONSITE, BILLING] = ['c1', 'c2', 'c3'];
  const open = (id: string, componentIds: readonly string[], services: readonly string[] = [], ignored: readonly string[] = []): OpenIncident => ({ id, componentIds, services, ignored });

  it.each<readonly [string, { readonly componentIds: readonly string[]; readonly services: readonly string[] }, readonly OpenIncident[], string | undefined]>([
    ['the newest that names one of its components', { componentIds: [ONSITE, SIGN_IN], services: ['x'] }, [open('billing', [BILLING]), open('new', [SIGN_IN, BILLING]), open('old', [ONSITE])], 'new'],
    ['one that already has an alert of the same service, though it does not name what it affects', { componentIds: [SIGN_IN], services: ['Auth-API'] }, [open('other', [BILLING], ['reports']), open('billing', [BILLING], ['auth-api'])], 'billing'],
    ['none of the same service once a person said that what it affects is not part of it', { componentIds: [SIGN_IN], services: ['auth-api'] }, [open('billing', [BILLING], ['auth-api'], [ONSITE, SIGN_IN])], undefined],
    ['one of the same service that affects something else too', { componentIds: [SIGN_IN, ONSITE], services: ['auth-api'] }, [open('billing', [BILLING], ['auth-api'], [SIGN_IN])], 'billing'],
    ['one of the same service while nobody said what it affects', { componentIds: [], services: ['Legacy-Sync'] }, [open('other', [], ['reports']), open('same', [], ['legacy-sync'])], 'same'],
    ['one of the same service whose components a person chose', { componentIds: [], services: ['legacy-sync'] }, [open('chosen', [BILLING], ['legacy-sync'], [ONSITE])], 'chosen'],
    ['one without a component, of a service that has one since', { componentIds: [BILLING], services: ['legacy-sync'] }, [open('before', [], ['legacy-sync'])], 'before'],
    ['the one that names a component before a newer one of the same service', { componentIds: [BILLING], services: ['legacy-sync'] }, [open('service', [], ['legacy-sync']), open('component', [BILLING])], 'component'],
    ['none without a component nor a service in common', { componentIds: [], services: ['legacy-sync'] }, [open('a', []), open('b', [BILLING], ['reports'])], undefined],
    ['none when nothing is open', { componentIds: [SIGN_IN], services: ['auth-api'] }, [], undefined],
  ])('is %s', (_, alert, incidents, expected) => {
    expect(incidentOf(alert, incidents)).toBe(expected);
  });
});
