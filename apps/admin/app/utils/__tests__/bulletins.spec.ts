import { describe, expect, it } from 'vitest';
import type { AgentMe, Bulletin, BulletinSummary, ServiceCatalog } from '@tasuke/sdk';
import { i18n, setLocale } from '../../test-support/setup';
import { setDisplayTimeZone } from '../format';
import {
  affectedLine,
  changeRequest,
  draftForm,
  draftRequest,
  elapsedWords,
  formOfBulletin,
  groupCards,
  instantOf,
  mayDraft,
  mayPublish,
  onStatusPage,
  previewWidgets,
  scheduleOf,
  silentMinutes,
  sinceWords,
  spansGroups,
  windowOf,
  worstImpact,
} from '../bulletins';

const agent = (over: Partial<AgentMe> = {}): AgentMe => ({ kind: 'AGENT', id: 'a', memberships: [], platformAdmin: false, ...over }) as AgentMe;
const member = (role: string) => [{ productId: 'p', role }] as AgentMe['memberships'];

const w1 = { kind: 'PRODUCT' as const, id: 'w1' };
const w2 = { kind: 'PRODUCT' as const, id: 'w2' };
const catalog: ServiceCatalog = {
  widgets: [{ ...w1, name: 'iBuilder', products: [] }, { ...w2, name: 'Agilice', products: [] }],
  groups: [
    { id: 'g1', name: 'iBuilder', visibility: { kind: 'SOME', widgets: [w1] }, onStatusPage: false, state: 'DOWN', components: [{ id: 'c1', name: 'Ingreso', state: 'DOWN' }, { id: 'c2', name: 'App', state: 'DEGRADED' }] },
    { id: 'g2', name: 'Agilice', visibility: { kind: 'ALL' }, onStatusPage: false, state: 'OPERATIONAL', components: [{ id: 'c3', name: 'Documentos', state: 'OPERATIONAL' }] },
  ],
  components: [{ id: 'c4', name: 'Correo', state: 'OPERATIONAL', visibility: { kind: 'SOME', widgets: [w2] } }],
  ungroupedOnStatusPage: false,
};

describe('who does what with a bulletin', () => {
  it('lets a Publicador and the administrator publish, nobody else', () => {
    expect(mayPublish(agent({ bulletinPublisher: true }))).toBe(true);
    expect(mayPublish(agent({ platformAdmin: true }))).toBe(true);
    expect(mayPublish(agent({ memberships: member('PRODUCT_ADMIN') }))).toBe(false);
    expect(mayPublish(undefined)).toBe(false);
  });

  it('lets who publishes, or has a role above Lector in Desk, write a draft', () => {
    expect(mayDraft(agent({ bulletinPublisher: true }))).toBe(true);
    expect(mayDraft(agent({ memberships: member('AGENT') }))).toBe(true);
    expect(mayDraft(agent({ memberships: member('VIEWER') }))).toBe(false);
    expect(mayDraft(agent({ knowledgeMemberships: [{ productId: 'p', role: 'ADMIN' }] as never }))).toBe(false);
  });
});

describe('what a bulletin says', () => {
  const component = (id: string, name: string, groupName: string | null, impact: 'DOWN' | 'DEGRADED' = 'DOWN') => ({ id, name, groupName, impact, archived: false });

  it('takes the worst impact and names components by group', () => {
    const list = [component('c2', 'App', 'iBuilder', 'DEGRADED'), component('c1', 'Ingreso', 'iBuilder'), component('c4', 'Correo', null)];
    expect(worstImpact(list)).toBe('DOWN');
    expect(worstImpact([])).toBeUndefined();
    expect(worstImpact([{ impact: null }])).toBeUndefined(); // a maintenance says none
    expect(affectedLine(list)).toBe('iBuilder · App, Ingreso; Correo');
  });

  it('counts elapsed time in hours and minutes', () => {
    expect(elapsedWords(40 * 60_000)).toBe('40 min');
    expect(elapsedWords(100 * 60_000)).toBe('1 h 40 min');
    expect(elapsedWords(120 * 60_000)).toBe('2 h');
    expect(elapsedWords(26 * 3_600_000)).toBe('1 d 2 h');
  });

  it.each([
    ['es', 20_000, 'Desde las 10:00, hace un momento'],
    ['es', 4 * 60_000, 'Desde las 10:00, hace 4 min'],
    ['es', 26 * 3_600_000, 'Desde el 26 dic 2026, 10:00, hace 1 d 2 h'],
    ['en', 20_000, 'Since 10:00, a moment ago'],
    ['en', 100 * 60_000, 'Since 10:00, 1 h 40 min ago'],
  ] as const)('says since when, in %s, %i ms later', (locale, later, words) => {
    setLocale(locale);
    setDisplayTimeZone('UTC');
    const at = '2026-12-26T10:00:00.000Z';
    expect(sinceWords(at, { t: (key, named) => i18n.global.t(key, named), locale, now: Date.parse(at) + later })).toBe(words);
    setDisplayTimeZone(undefined);
  });

  it('says how long an open one has had no news, from 30 minutes on', () => {
    const at = '2026-12-26T10:00:00.000Z';
    expect(silentMinutes(at, Date.parse(at) + 29 * 60_000)).toBeUndefined();
    expect(silentMinutes(at, Date.parse(at) + 55 * 60_000)).toBe(55);
  });

  it('gives each group a card with its state, its open incidents and the maintenance that comes first', () => {
    const open = [
      { id: 'i1', kind: 'INCIDENT', schedule: null, components: [component('c1', 'Ingreso', 'iBuilder'), component('c2', 'App', 'iBuilder')] },
      { id: 'm2', kind: 'MAINTENANCE', schedule: { startsAt: '2027-01-09T01:00:00.000Z' }, components: [component('c3', 'Documentos', 'Agilice')] },
      { id: 'm1', kind: 'MAINTENANCE', schedule: { startsAt: '2027-01-03T01:00:00.000Z' }, components: [component('c3', 'Documentos', 'Agilice'), component('c1', 'Ingreso', 'iBuilder')] },
    ] as unknown as BulletinSummary[];
    expect(groupCards(catalog, open).map((card) => ({ ...card, maintenance: card.maintenance?.id }))).toEqual([
      { id: 'g1', name: 'iBuilder', state: 'DOWN', open: 1, maintenance: 'm1' },
      { id: 'g2', name: 'Agilice', state: 'OPERATIONAL', open: 0, maintenance: 'm1' },
      { id: 'ungrouped', name: undefined, state: 'OPERATIONAL', open: 0, maintenance: undefined },
    ]);
    const components = [{ ...catalog.components[0]!, state: 'MAINTENANCE' as const }, { ...catalog.components[0]!, id: 'c5' }];
    expect(groupCards({ ...catalog, components }, []).at(-1)?.state).toBe('MAINTENANCE');
  });
});

describe('who will see it', () => {
  it('answers per widget what it shows, with the group only when the widget shows more than one', () => {
    expect(previewWidgets(catalog, ['c1', 'c4'])).toEqual([
      { key: 'PRODUCT:w1', name: 'iBuilder', componentIds: ['c1'], multiGroup: true },
      { key: 'PRODUCT:w2', name: 'Agilice', componentIds: ['c4'], multiGroup: false },
    ]);
    expect(previewWidgets(catalog, ['c3']).map((widget) => widget.componentIds)).toEqual([['c3'], ['c3']]);
    expect(previewWidgets(catalog, []).every((widget) => widget.componentIds.length === 0)).toBe(true);
  });

  it('knows whether a public page that is on names one of them', () => {
    const pages = { ...catalog, groups: catalog.groups.map((group) => ({ ...group, onStatusPage: group.id === 'g1' })) };
    const naming = (...ids: string[]) => ({ companyIds: null, components: ids.map((componentId) => ({ componentId, impact: null })) });
    expect([naming('c1'), naming('c3', 'c2'), naming('c3'), naming('c4'), naming()].map((form) => onStatusPage(pages, form))).toEqual([true, true, false, false, false]);
    expect([naming('c1'), naming('c4')].map((form) => onStatusPage({ ...catalog, ungroupedOnStatusPage: true }, form))).toEqual([false, true]);
    // What is for some companies is not for whoever has the link.
    expect(onStatusPage(pages, { ...naming('c1'), companyIds: ['co1'] })).toBe(false);
  });

  it('says when the components are of more than one group, those without one apart', () => {
    expect(spansGroups(catalog, ['c1', 'c2'])).toBe(false);
    expect(spansGroups(catalog, ['c1', 'c3'])).toBe(true);
    expect(spansGroups(catalog, ['c1', 'c4'])).toBe(true);
  });
});

describe('the form of a draft', () => {
  it('turns a day and a time of the agent zone into an instant, across a change of clocks', () => {
    expect(instantOf('2026-12-26', '09:12', 'UTC')).toBe('2026-12-26T09:12:00.000Z');
    expect(instantOf('2026-12-26', '09:12', 'America/Santiago')).toBe('2026-12-26T12:12:00.000Z');
    expect(instantOf('2026-09-06', '12:00', 'America/Santiago')).toBe('2026-09-06T15:00:00.000Z');
    expect(instantOf('', '09:12', 'UTC')).toBeNull();
  });

  it('starts as an investigation that began now', () => {
    const empty = { day: '', from: '', to: '', endDay: null, seenDay: null };
    expect(draftForm(Date.parse('2026-12-26T09:12:30.000Z'), 'UTC', 'INCIDENT')).toEqual({ kind: 'INCIDENT', title: '', text: '', components: [], companyIds: null, stage: 'INVESTIGATING', day: '2026-12-26', time: '09:12', window: empty });
  });

  it('reads a saved draft and sends it back as it was', () => {
    const bulletin = {
      kind: 'INCIDENT',
      title: 'No se puede ingresar',
      draftText: 'Estamos mirando.',
      stage: 'IDENTIFIED',
      startedAt: '2026-12-26T09:12:00.000Z',
      components: [{ id: 'c1', name: 'Ingreso', groupName: 'iBuilder', impact: 'DOWN', archived: false }],
      companies: null,
    } as unknown as Bulletin;
    expect(draftRequest(formOfBulletin(bulletin, 'UTC'), 'UTC')).toEqual({
      kind: 'INCIDENT',
      title: 'No se puede ingresar',
      text: 'Estamos mirando.',
      stage: 'IDENTIFIED',
      startedAt: '2026-12-26T09:12:00.000Z',
      components: [{ componentId: 'c1', impact: 'DOWN' }],
      audience: { kind: 'ALL' },
    });
    const forSome = (companies: Bulletin['companies']) => draftRequest(formOfBulletin({ ...bulletin, companies }, 'UTC'), 'UTC').audience;
    expect([forSome([{ id: 'e1', name: 'Norte' }]), forSome([])]).toEqual([{ kind: 'SOME', companyIds: ['e1'] }, { kind: 'SOME', companyIds: [] }]);
  });

  it('keeps without an impact what an alert brought, in a draft only', () => {
    const brought = { kind: 'INCIDENT', title: '', draftText: null, stage: 'INVESTIGATING', startedAt: '2026-12-26T09:12:00.000Z', components: [{ id: 'c1', name: 'Ingreso', groupName: 'iBuilder', impact: null, archived: false }], companies: null } as unknown as Bulletin;
    const form = formOfBulletin(brought, 'UTC');
    expect(draftRequest(form, 'UTC')).toMatchObject({ title: '', components: [{ componentId: 'c1', impact: null }] });
    expect(changeRequest(form, brought, 2, 'UTC')).toBeUndefined();
  });
});

describe('when a maintenance is', () => {
  const ZONE = 'America/Santiago';
  const hours = (over: Partial<Parameters<typeof scheduleOf>[0]> = {}) => ({ day: '2027-01-02', from: '22:00', to: '23:30', endDay: null, seenDay: null, ...over });
  const startsAt = '2027-01-03T01:00:00.000Z';

  it.each([
    ['on one day', hours(), { startsAt, endsAt: '2027-01-03T02:30:00.000Z', visibleFrom: null }],
    ['past midnight', hours({ to: '02:00' }), { startsAt, endsAt: '2027-01-03T05:00:00.000Z', visibleFrom: null }],
    ['a whole day', hours({ to: '22:00' }), { startsAt, endsAt: '2027-01-04T01:00:00.000Z', visibleFrom: null }],
    ['until another day', hours({ endDay: '2027-01-04', to: '08:00' }), { startsAt, endsAt: '2027-01-04T11:00:00.000Z', visibleFrom: null }],
    ['seen from a day on', hours({ seenDay: '2026-12-30' }), { startsAt, endsAt: '2027-01-03T02:30:00.000Z', visibleFrom: '2026-12-30T03:00:00.000Z' }],
    ['not known yet', hours({ day: '', from: '', to: '' }), { startsAt: null, endsAt: null, visibleFrom: null }],
  ])('is asked and read back the same: %s', (_, form, schedule) => {
    expect(scheduleOf(form, ZONE)).toEqual(schedule);
    expect(windowOf(schedule, ZONE)).toEqual(form);
  });

  it('does not know its end while the other day it ends on is not said', () => {
    expect(scheduleOf(hours({ endDay: '' }), ZONE)).toEqual({ startsAt, endsAt: null, visibleFrom: null });
  });

  const maintenance = {
    kind: 'MAINTENANCE',
    title: 'Mantención de documentos',
    draftText: 'Vamos a ampliar el espacio.',
    stage: 'SCHEDULED',
    startedAt: null,
    schedule: { startsAt: '2027-01-03T01:00:30.000Z', endsAt: '2027-01-03T02:30:00.000Z', visibleFrom: null },
    components: [{ id: 'c3', name: 'Documentos', groupName: 'Agilice', impact: null, archived: false }],
    companies: null,
  } as unknown as Bulletin;
  const said = { kind: 'MAINTENANCE', title: 'Mantención de documentos', audience: { kind: 'ALL' }, components: [{ componentId: 'c3' }] };

  it('sends a draft with its hours, and neither a stage nor an impact', () => {
    expect(draftRequest(formOfBulletin(maintenance, ZONE), ZONE)).toEqual({ ...said, text: 'Vamos a ampliar el espacio.', schedule: { startsAt, endsAt: '2027-01-03T02:30:00.000Z', visibleFrom: null } });
  });

  it('sends back the hours nobody touched as they were read, those moved, and nothing without one of them', () => {
    const form = formOfBulletin(maintenance, ZONE);
    expect(changeRequest({ ...form, title: ' Corregido ' }, maintenance, 3, ZONE)).toEqual({ ...said, expectedVersion: 3, title: 'Corregido', schedule: maintenance.schedule });
    expect(changeRequest({ ...form, window: { ...form.window, to: '23:45' } }, maintenance, 3, ZONE)).toEqual({ ...said, expectedVersion: 3, schedule: { startsAt, endsAt: '2027-01-03T02:45:00.000Z', visibleFrom: null } });
    expect(changeRequest({ ...form, window: { ...form.window, to: '' } }, maintenance, 3, ZONE)).toBeUndefined();
  });

  it('changes an incident by its title, its components and its companies only', () => {
    const incident = { ...maintenance, kind: 'INCIDENT', schedule: null, stage: 'IDENTIFIED', components: [{ id: 'c1', name: 'Ingreso', groupName: 'iBuilder', impact: 'DOWN', archived: false }], companies: [{ id: 'e1', name: 'Norte' }] } as unknown as Bulletin;
    expect(changeRequest(formOfBulletin(incident, ZONE), incident, 4, ZONE)).toEqual({ expectedVersion: 4, kind: 'INCIDENT', title: 'Mantención de documentos', audience: { kind: 'SOME', companyIds: ['e1'] }, components: [{ componentId: 'c1', impact: 'DOWN' }] });
  });
});
