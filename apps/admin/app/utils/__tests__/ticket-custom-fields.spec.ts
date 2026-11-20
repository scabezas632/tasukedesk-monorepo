import { describe, expect, it } from 'vitest';
import type { TicketCustomFieldValue, Topic } from '@tasuke/sdk';
import { changedValues, inputOf, ticketFieldsView, valueText } from '../ticket-custom-fields';
import { aCatalog, aField } from './custom-field-fixtures';

const topics: Topic[] = [
  { id: 'tech', name: 'Incidencia técnica', productId: 'p', parentTopicId: null, depth: 1, archived: false },
  { id: 'new', name: 'Nueva obra', productId: 'p', parentTopicId: null, depth: 1, archived: false },
];
const project = aField({ id: 'f1', key: 'projectId', label: 'Obra' });
const platform = aField({ id: 'f2', key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
const urgent = aField({ id: 'f3', key: 'urgent', label: 'Urgente', type: 'CHECKBOX' });
const users = aField({ id: 'f4', key: 'users', label: 'Usuarios', type: 'NUMBER' });
const legacy = aField({ id: 'f5', key: 'legacy', label: 'Sistema antiguo', archived: true });
const catalog = aCatalog([project, platform, urgent, users, legacy], [
  { topicId: 'tech', fieldId: 'f1', rule: 'REQUIRED' },
  { topicId: 'new', fieldId: 'f1', rule: 'HIDDEN' },
]);
const values: TicketCustomFieldValue[] = [
  { fieldId: 'f2', key: 'platform', fill: 'MANUAL', value: 'app', label: 'App móvil (antes)' },
  { fieldId: 'f5', key: 'legacy', fill: 'MANUAL', value: 'SAP' },
];

describe('the «Campos» section of a ticket (ADR-0118 §6, §10)', () => {
  it('names the values by their labels, shows the empty fields its topic asks for and flags the required ones', () => {
    const view = ticketFieldsView(values, catalog, topics, 'tech');
    expect(view.applicable.map((row) => [row.label, row.required, row.value?.value])).toEqual([['Obra', true, undefined], ['Plataforma', false, 'app'], ['Urgente', false, undefined], ['Usuarios', false, undefined]]);
    expect(view.missing.map((row) => row.key)).toEqual(['projectId']);
  });

  it('keeps apart the values the topic does not show, archived fields included', () => {
    const view = ticketFieldsView([...values, { fieldId: 'f1', key: 'projectId', fill: 'MANUAL', value: 'Las Condes' }], catalog, topics, 'new');
    expect(view.notApplicable.map((row) => [row.label, row.archived])).toEqual([['Sistema antiguo', true], ['Obra', false]]);
    expect(view.missing).toEqual([]);
  });

  it('shows every value by its key when the catalog could not be read', () => {
    const view = ticketFieldsView(values, undefined, topics, 'tech');
    expect(view.applicable.map((row) => row.label)).toEqual(['platform', 'legacy']);
    expect(view.missing).toEqual([]);
  });

  it('says an option by the label saved with it, a checkbox as yes or no', () => {
    const words = { yes: 'Sí', no: 'No' };
    const view = ticketFieldsView([...values, { fieldId: 'f3', key: 'urgent', fill: 'MANUAL', value: false }], catalog, topics, null);
    expect(valueText(view.applicable.find((row) => row.key === 'platform')!, words)).toBe('App móvil (antes)');
    expect(valueText(view.applicable.find((row) => row.key === 'urgent')!, words)).toBe('No');
    expect(valueText({ fieldId: 'f2', key: 'platform', label: 'Plataforma', field: platform, value: { fieldId: 'f2', key: 'platform', fill: 'MANUAL', value: 'web' }, required: false, archived: false }, words)).toBe('Web');
  });
});

describe('changing the values of a ticket', () => {
  const rows = ticketFieldsView([{ fieldId: 'f2', key: 'platform', fill: 'MANUAL', value: 'app' }, { fieldId: 'f4', key: 'users', fill: 'MANUAL', value: 3 }], catalog, topics, 'tech').applicable;
  const start = Object.fromEntries(rows.map((row) => [row.key, inputOf(row)]));

  it('sends only what changed, a number as a number and an emptied field as null', () => {
    expect(changedValues(rows, start)).toEqual({ values: {}, problems: {} });
    expect(changedValues(rows, { ...start, projectId: '  Las Condes ', users: '', urgent: true, platform: 'web' })).toEqual({ values: { projectId: 'Las Condes', users: null, urgent: true, platform: 'web' }, problems: {} });
    expect(changedValues(rows, { ...start, users: '12' }).values).toEqual({ users: 12 });
  });

  it('says a value the type refuses before sending', () => {
    expect(changedValues(rows, { ...start, projectId: 'x'.repeat(501) }).problems).toEqual({ projectId: 'TOO_LONG' });
    expect(changedValues(rows, { ...start, users: 'abc' }).problems).toEqual({ users: 'TYPE' });
  });
});
