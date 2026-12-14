import { describe, expect, it } from 'vitest';
import type { AutomationRuleRun } from '@tasuke/sdk';
import es from '../../../i18n/locales/es.json';
import { i18n } from '../../test-support/setup';
import { createLookup } from '../directory';
import { runEventLabel, sayActionResult, sayLastRan, sayRefusal } from '../automation-rule-runs';

const words = { t: (key: string, params?: Record<string, unknown>) => i18n.global.t(key, params ?? {}), te: (key: string) => i18n.global.te(key), locale: 'es' };
const id = (end: string): string => `00000000-0000-7000-8000-0000000000${end}`;
const lookup = createLookup({
  defaultNewStatusId: id('01'),
  statuses: [
    { id: id('01'), name: 'Nuevo', category: 'NEW', archived: false, position: 0, syncRole: null },
    { id: id('02'), name: 'En progreso', category: 'OPEN', archived: false, position: 1, syncRole: null },
  ] as never,
  topics: [
    { id: id('11'), name: 'App', parentTopicId: null, depth: 1, archived: false },
    { id: id('12'), name: 'Acceso', parentTopicId: id('11'), depth: 2, archived: false },
  ] as never,
  teams: [],
  agents: [{ id: id('21'), displayName: 'Ada Lovelace', active: true }] as never,
  companies: [],
});
type Action = AutomationRuleRun['actions'][number];
const say = (action: Action) => sayActionResult(action, lookup, words);

describe('what an action of a rule did, in words', () => {
  it.each<[string, Action, { what: string; change?: { from: string; to: string } }]>([
    ['the priority', { type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } }, { what: 'Prioridad', change: { from: 'Normal', to: 'Alta' } }],
    ['an assignee', { type: 'SET_ASSIGNEE', outcome: 'DONE', change: { from: null, to: id('21') } }, { what: 'Responsable', change: { from: 'Sin asignar', to: 'Ada Lovelace' } }],
    ['a topic, by its whole path', { type: 'SET_TOPIC', outcome: 'DONE', change: { from: null, to: id('12') } }, { what: 'Tema', change: { from: 'Sin tema', to: 'App › Acceso' } }],
    ['an exact status', { type: 'SET_STATUS', outcome: 'DONE', change: { from: id('01'), to: id('02') } }, { what: 'Estado', change: { from: 'Nuevo', to: 'En progreso' } }],
    ['a status category, by the status it led to', { type: 'SET_STATUS_CATEGORY', outcome: 'DONE', change: { from: id('01'), to: id('02') } }, { what: 'Estado', change: { from: 'Nuevo', to: 'En progreso' } }],
    ['a value nobody can name any more', { type: 'SET_ASSIGNEE', outcome: 'DONE', change: { from: id('99'), to: null } }, { what: 'Responsable', change: { from: '(ya no disponible)', to: 'Sin asignar' } }],
  ])('names %s before and after', (_, action, said) => {
    expect(say(action)).toEqual({ ...said, outcome: 'DONE' });
  });

  it.each<[Action, string]>([
    [{ type: 'SET_PRIORITY', outcome: 'UNCHANGED', change: { from: 'HIGH', to: 'HIGH' } }, 'La prioridad ya era Alta'],
    [{ type: 'SET_ASSIGNEE', outcome: 'UNCHANGED', change: { from: id('21'), to: id('21') } }, 'El responsable ya era Ada Lovelace'],
    [{ type: 'SET_ASSIGNEE', outcome: 'UNCHANGED', change: { from: null, to: null } }, 'Ya estaba sin asignar'],
    [{ type: 'SET_TOPIC', outcome: 'UNCHANGED', change: { from: id('12'), to: id('12') } }, 'El tema ya era App › Acceso'],
    [{ type: 'SET_STATUS', outcome: 'UNCHANGED', change: { from: id('02'), to: id('02') } }, 'El estado ya era En progreso'],
  ])('says the ticket already was so: %j', (action, what) => {
    expect(say(action)).toEqual({ what, outcome: 'UNCHANGED' });
  });

  it('says what the action was when it keeps no values: a note, a tag, a notice, or a run logged before they were kept', () => {
    expect(say({ type: 'ADD_INTERNAL_NOTE', outcome: 'DONE' })).toEqual({ what: 'Agregar nota interna', outcome: 'DONE' });
    expect(say({ type: 'SET_PRIORITY', outcome: 'DONE' })).toEqual({ what: 'Cambiar prioridad', outcome: 'DONE' });
    expect(say({ type: 'FUTURE_ACTION' as Action['type'], outcome: 'DONE' })).toEqual({ what: 'Acción desconocida', outcome: 'DONE' });
  });

  it('says why an action was refused', () => {
    expect(say({ type: 'SET_STATUS', outcome: 'REFUSED', code: 'INVALID_TRANSITION' })).toEqual({ what: 'Cambiar estado', outcome: 'REFUSED', reason: es.config.automations.refusal.INVALID_TRANSITION });
    expect(say({ type: 'SET_TOPIC', outcome: 'REFUSED' })).toEqual({ what: 'Cambiar tema', outcome: 'REFUSED' });
  });
});

describe('why a rule could not do something', () => {
  it('has its own words, else those of the panel, else says nothing of the code', () => {
    expect(sayRefusal('AUTOMATION_CHANGE_LIMIT_REACHED', words)).toBe(es.config.automations.refusal.AUTOMATION_CHANGE_LIMIT_REACHED);
    expect(sayRefusal('TAG_NOT_AVAILABLE', words)).toBe(es.errors.TAG_NOT_AVAILABLE);
    expect(sayRefusal('SOMETHING_NEW', words)).toBe(es.config.automations.refusal.OTHER);
  });
});

describe('what triggered a run', () => {
  it('names the event, or the hourly check of a rule by time', () => {
    expect(runEventLabel('CUSTOMER_REPLIED', words)).toBe(es.config.automations.trigger.event.CUSTOMER_REPLIED);
    expect(runEventLabel(null, words)).toBe('En el control horario');
    expect(runEventLabel('FUTURE_EVENT' as AutomationRuleRun['event'], words)).toBe('Disparador desconocido');
  });
});

describe('the last time a rule applied', () => {
  const now = Date.parse('2026-12-14T15:00:00Z');
  const last = (lastRanAt: string | null, createdAt = '2026-12-01T10:00:00Z') => sayLastRan({ lastRanAt, createdAt }, now, words);

  it('is said by the day when it is close, else by its date', () => {
    expect(last('2026-12-14T13:48:00Z')).toMatch(/^Última vez: hoy, \d\d:48$/);
    expect(last('2026-12-03T13:48:00Z')).toMatch(/^Última vez: 3 dic 2026, \d\d:48$/);
  });

  it('is «never» only for a rule younger than what the history keeps', () => {
    expect(last(null)).toBe('Nunca se aplicó');
    expect(last(null, '2026-08-01T10:00:00Z')).toBe('Sin aplicarse en 90 días');
  });
});
