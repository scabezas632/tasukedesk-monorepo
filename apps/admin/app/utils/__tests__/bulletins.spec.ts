import { describe, expect, it } from 'vitest';
import type { AgentMe, Bulletin, ServiceCatalog } from '@tasuke/sdk';
import {
  affectedLine,
  draftForm,
  draftRequest,
  elapsedWords,
  formOfBulletin,
  groupCards,
  instantOf,
  mayDraft,
  mayPublish,
  previewWidgets,
  silentMinutes,
  spansGroups,
  worstImpact,
} from '../bulletins';

const agent = (over: Partial<AgentMe> = {}): AgentMe => ({ kind: 'AGENT', id: 'a', memberships: [], platformAdmin: false, ...over }) as AgentMe;
const member = (role: string) => [{ productId: 'p', role }] as AgentMe['memberships'];

const w1 = { kind: 'PRODUCT' as const, id: 'w1' };
const w2 = { kind: 'PRODUCT' as const, id: 'w2' };
const catalog: ServiceCatalog = {
  widgets: [{ ...w1, name: 'iBuilder', products: [] }, { ...w2, name: 'Agilice', products: [] }],
  groups: [
    { id: 'g1', name: 'iBuilder', visibility: { kind: 'SOME', widgets: [w1] }, state: 'DOWN', components: [{ id: 'c1', name: 'Ingreso', state: 'DOWN' }, { id: 'c2', name: 'App', state: 'DEGRADED' }] },
    { id: 'g2', name: 'Agilice', visibility: { kind: 'ALL' }, state: 'OPERATIONAL', components: [{ id: 'c3', name: 'Documentos', state: 'OPERATIONAL' }] },
  ],
  components: [{ id: 'c4', name: 'Correo', state: 'OPERATIONAL', visibility: { kind: 'SOME', widgets: [w2] } }],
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
    expect(affectedLine(list)).toBe('iBuilder · App, Ingreso; Correo');
  });

  it('counts elapsed time in hours and minutes', () => {
    expect(elapsedWords(40 * 60_000)).toBe('40 min');
    expect(elapsedWords(100 * 60_000)).toBe('1 h 40 min');
    expect(elapsedWords(120 * 60_000)).toBe('2 h');
    expect(elapsedWords(26 * 3_600_000)).toBe('1 d 2 h');
  });

  it('says how long an open one has had no news, from 30 minutes on', () => {
    const at = '2026-12-26T10:00:00.000Z';
    expect(silentMinutes(at, Date.parse(at) + 29 * 60_000)).toBeUndefined();
    expect(silentMinutes(at, Date.parse(at) + 55 * 60_000)).toBe(55);
  });

  it('gives each group a card with its state and its open incidents', () => {
    const open = [{ components: [component('c1', 'Ingreso', 'iBuilder'), component('c2', 'App', 'iBuilder')] }];
    expect(groupCards(catalog, open)).toEqual([
      { id: 'g1', name: 'iBuilder', state: 'DOWN', open: 1 },
      { id: 'g2', name: 'Agilice', state: 'OPERATIONAL', open: 0 },
      { id: 'ungrouped', name: undefined, state: 'OPERATIONAL', open: 0 },
    ]);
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
    expect(draftForm(Date.parse('2026-12-26T09:12:30.000Z'), 'UTC')).toEqual({ title: '', text: '', components: [], companyIds: null, stage: 'INVESTIGATING', day: '2026-12-26', time: '09:12' });
  });

  it('reads a saved draft and sends it back as it was', () => {
    const bulletin = {
      title: 'No se puede ingresar',
      draftText: 'Estamos mirando.',
      stage: 'IDENTIFIED',
      startedAt: '2026-12-26T09:12:00.000Z',
      components: [{ id: 'c1', name: 'Ingreso', groupName: 'iBuilder', impact: 'DOWN', archived: false }],
      companies: null,
    } as unknown as Bulletin;
    expect(draftRequest(formOfBulletin(bulletin, 'UTC'), 'UTC')).toEqual({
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
});
