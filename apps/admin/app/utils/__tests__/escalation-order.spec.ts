import { describe, expect, it } from 'vitest';
import es from '../../../i18n/locales/es.json';
import { headOf } from '../column-order';
import { escalationApiOrder, escalationColumns, escalationHome, escalationSorts, isEscalationSort, shownEscalationSort } from '../escalation-order';
import type { EscalationOrderContext } from '../escalation-order';

const t = (key: string, params: Record<string, unknown> = {}): string => {
  const found = key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], es);
  if (typeof found !== 'string') throw new Error(`no words for ${key}`);
  return found.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]));
};
const queue = (context: Partial<EscalationOrderContext> = {}): EscalationOrderContext => ({ screen: 'queue', state: 'open', table: true, oneTeam: false, own: false, ...context });
const mine = (context: Partial<EscalationOrderContext> = {}): EscalationOrderContext => queue({ screen: 'mine', ...context });
const ids = (context: EscalationOrderContext) => escalationColumns(context, t).map((column) => column.id);
const labels = (context: EscalationOrderContext) => escalationSorts(context, t).map((option) => option.label);

// ADR-0161 §5: every column of the escalations orders the list, and the order each screen opens by does not change.
describe('the columns that order the escalations', () => {
  it('are all of them on «Abiertas»', () => {
    expect(ids(queue())).toEqual(['priority', 'subject', 'due', 'state', 'team', 'assignee']);
    expect(ids(mine())).toEqual(['priority', 'subject', 'due', 'state', 'team', 'assignee']);
  });

  it.each([
    ['the clock, where none runs', queue({ state: 'RESOLVED' }), ['due', 'state']],
    ['the state, in the tab of one', queue({ state: 'PENDING' }), ['state']],
    ['the clock, over the closed group of an old address', mine({ state: 'closed' }), ['due']],
    ['the state, on the board', queue({ table: false }), ['state']],
    ['the team, with one', queue({ oneTeam: true }), ['team']],
    ['who holds it, when it is always the viewer', queue({ own: true }), ['assignee']],
  ])('leave out %s', (_, context, left) => {
    expect(['priority', 'subject', 'due', 'state', 'team', 'assignee'].filter((id) => !ids(context).includes(id))).toEqual(left);
  });

  it('show the SLA as the one that orders the queue, and turn it around with the first press', () => {
    const [due] = escalationColumns(queue(), t).filter((column) => column.id === 'due');
    expect(headOf(due!, 'default', escalationHome(queue()))).toMatchObject({ direction: 'ascending', next: 'due-desc' });
    expect(headOf(due!, 'due-desc', escalationHome(queue()))).toMatchObject({ direction: 'descending', next: 'default' });
  });

  it('show none as the one that orders «Mis derivaciones», which has an order of its own', () => {
    for (const column of escalationColumns(mine(), t)) expect(headOf(column, 'default', escalationHome(mine())).direction).toBe('none');
  });
});

describe('the «Orden» select of the escalations', () => {
  it('has the order of the screen, what the heads do and the opening', () => {
    expect(labels(queue())).toEqual([
      'Prioridad: urgente primero',
      'Prioridad: baja primero',
      'Asunto: de la A a la Z',
      'Asunto: de la Z a la A',
      'SLA: vence antes',
      'SLA: vence después',
      'Estado: del primero al último',
      'Estado: del último al primero',
      'Equipo: de la A a la Z',
      'Equipo: de la Z a la A',
      'Responsable: de la A a la Z',
      'Responsable: de la Z a la A',
      'Apertura: más recientes primero',
      'Apertura: más antiguas primero',
    ]);
    expect(escalationSorts(queue(), t).find((option) => option.value === 'default')?.label).toBe('SLA: vence antes');
  });

  it('names the order no column has: who waits for an answer, and the last ones closed', () => {
    expect(escalationSorts(mine(), t)[0]).toEqual({ value: 'default', label: 'Esperan información primero' });
    expect(escalationSorts(mine({ state: 'RESOLVED' }), t)[0]).toEqual({ value: 'default', label: 'Cierre: más recientes primero' });
    expect(escalationSorts(queue({ state: 'closed' }), t)[0]).toEqual({ value: 'default', label: 'Cierre: más recientes primero' });
    expect(escalationSorts(mine({ state: 'PENDING' }), t).find((option) => option.value === 'default')?.label).toBe('SLA: vence antes');
    expect(escalationSorts(mine({ table: false }), t).find((option) => option.value === 'default')?.label).toBe('SLA: vence antes');
  });
});

describe('the order of the list on screen', () => {
  it('is the one of the address when the list offers it, else its own', () => {
    expect(shownEscalationSort(undefined, queue())).toBe('default');
    expect(shownEscalationSort('team-desc', queue())).toBe('team-desc');
    expect(shownEscalationSort('team-desc', queue({ oneTeam: true }))).toBe('default');
    expect(shownEscalationSort('due', queue())).toBe('default');
    expect(shownEscalationSort('due', mine())).toBe('due');
    expect(shownEscalationSort('opened-desc', queue({ state: 'RESOLVED' }))).toBe('opened-desc');
  });

  it('is asked to the API with its direction, and the screen’s own with nothing', () => {
    expect(escalationApiOrder('default')).toEqual({});
    expect(escalationApiOrder('subject')).toEqual({ sort: 'subject', direction: 'asc' });
    expect(escalationApiOrder('opened-desc')).toEqual({ sort: 'opened', direction: 'desc' });
  });

  it('knows its words', () => {
    expect(['priority', 'due-desc', 'opened'].every(isEscalationSort)).toBe(true);
    expect(['default', 'newest', 'status', '', undefined, ['due']].some(isEscalationSort)).toBe(false);
  });
});
