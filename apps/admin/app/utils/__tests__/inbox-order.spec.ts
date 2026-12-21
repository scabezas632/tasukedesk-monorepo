import type { CustomField } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import es from '../../../i18n/locales/es.json';
import { apiOrder, inboxColumns, inboxSorts, shownSort, sortOf } from '../inbox-order';

const ID = '01890a5d-ac96-774b-bcce-b302099a8057';
const field = (type: CustomField['type'], id = ID): CustomField => ({ id, label: 'Plan', type }) as CustomField;
const t = (key: string, params: Record<string, unknown> = {}): string => {
  const words = key.split('.').reduce<unknown>((at, part) => (at as Record<string, unknown>)[part], es) as string;
  return words.replace(/\{(\w+)\}/g, (_, name: string) => String(params[name]));
};
const TABLE = { fields: [], closed: false, table: true } as const;

describe('the order of the inbox (ADR-0161 §5)', () => {
  it('reads the orders it knows from the address and drops the rest', () => {
    for (const sort of ['triage', 'newest', 'oldest', 'priority-desc', 'subject', 'subject-desc', 'due', 'status-desc', 'assignee', 'lastMessage-desc', `field:${ID}`, `field:${ID}-desc`]) expect(sortOf(sort)).toBe(sort);
    for (const unknown of [undefined, '', 'random', 'subject-up', 'newest-desc', 'triage-desc', 'field:x', `field:${ID}-up`, ['subject']]) expect(sortOf(unknown)).toBeUndefined();
  });

  it('reads the priority as the order the inbox opens by, which is by priority already', () => {
    expect(sortOf('priority')).toBe('triage');
  });

  it('asks the API for the column and its direction, and for its own orders as always', () => {
    expect(apiOrder('triage')).toEqual({ sort: 'triage' });
    expect(apiOrder('newest')).toEqual({ sort: 'newest' });
    expect(apiOrder('priority-desc')).toEqual({ sort: 'priority', direction: 'desc' });
    expect(apiOrder('due')).toEqual({ sort: 'due', direction: 'asc' });
    expect(apiOrder(`field:${ID}-desc`)).toEqual({ sort: 'customField', sortCustomFieldId: ID, direction: 'desc' });
  });

  it('offers what the headers do, and the creation, which has no column', () => {
    expect(inboxSorts(TABLE, t).map((option) => [option.value, option.label])).toEqual([
      ['triage', 'Prioridad: urgente primero'],
      ['priority-desc', 'Prioridad: baja primero'],
      ['subject', 'Asunto: de la A a la Z'],
      ['subject-desc', 'Asunto: de la Z a la A'],
      ['due', 'SLA: vence antes'],
      ['due-desc', 'SLA: vence después'],
      ['status', 'Estado: del primero al último'],
      ['status-desc', 'Estado: del último al primero'],
      ['assignee', 'Asignado: de la A a la Z'],
      ['assignee-desc', 'Asignado: de la Z a la A'],
      ['lastMessage-desc', 'Último mensaje: recientes primero'],
      ['lastMessage', 'Último mensaje: antiguos primero'],
      ['newest', 'Creación: más nuevos primero'],
      ['oldest', 'Creación: más antiguos primero'],
    ]);
  });

  it('leaves out what cannot change the list: the SLA of the closed tabs and the status of the board', () => {
    const ids = (context: Parameters<typeof inboxColumns>[0]): string[] => inboxColumns(context, t).map((column) => column.id);
    expect(ids({ ...TABLE, closed: true })).not.toContain('due');
    expect(ids({ ...TABLE, table: false })).not.toContain('status');
    expect(shownSort('due-desc', { ...TABLE, closed: true })).toBe('triage');
    expect(shownSort('due-desc', TABLE)).toBe('due-desc');
    expect(shownSort('status', { ...TABLE, table: false })).toBe('triage');
    expect(shownSort('oldest', { fields: [], closed: true, table: false })).toBe('oldest');
  });

  it('orders by a custom field only while its column is shown', () => {
    expect(shownSort(`field:${ID}`, TABLE)).toBe('triage');
    expect(shownSort(`field:${ID}-desc`, { ...TABLE, fields: [field('TEXT')] })).toBe(`field:${ID}-desc`);
  });

  it.each([
    ['TEXT', ['de la A a la Z', 'de la Z a la A']],
    ['NUMBER', ['de menor a mayor', 'de mayor a menor']],
    ['DATE', ['fechas más antiguas primero', 'fechas más recientes primero']],
    ['CHECKBOX', ['no primero', 'sí primero']],
    ['SELECT', ['en el orden de la lista', 'al revés de la lista']],
    ['MULTI_SELECT', ['en el orden de la lista', 'al revés de la lista']],
    ['FILE', ['con archivos primero', undefined]],
  ] as const)('says the order of a %s field in its own words', (type, words) => {
    const column = inboxColumns({ ...TABLE, fields: [field(type)] }, t).at(-1);
    expect([column?.id, column?.label, column?.asc, column?.desc]).toEqual([`field:${ID}`, 'Plan', ...words]);
  });
});
