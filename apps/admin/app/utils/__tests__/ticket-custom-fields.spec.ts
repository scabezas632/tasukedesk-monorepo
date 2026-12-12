import { describe, expect, it } from 'vitest';
import type { TicketCustomFieldValue, Topic } from '@tasuke/sdk';
import { changedValues, contextValueRows, inputOf, ticketFieldsView, valueText } from '../ticket-custom-fields';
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

describe('lists of attachment ids and empty lists (ADR-0143 §3)', () => {
  const words = { yes: 'Sí', no: 'No', files: (count: number) => `${count} archivos` };
  const uuid = '7c1f3a52-9d4e-4b6a-8e21-5f0a9b3c7d10';
  const row = (value: TicketCustomFieldValue['value'], field?: ReturnType<typeof aField>) => ({ fieldId: 'fx', key: 'plans', label: 'plans', ...(field === undefined ? {} : { field }), value: { fieldId: 'fx', key: 'plans', fill: 'MANUAL' as const, value }, required: false, archived: false });

  it('uses the label saved with a value of a field the catalog cannot name, even when its option values are UUIDs (an archived SELECT is not a FILE)', () => {
    const labelled = { ...row([uuid]), value: { fieldId: 'fx', key: 'plans', fill: 'MANUAL' as const, value: [uuid], label: ['Plan Oro'] } };
    expect(valueText(labelled, words)).toBe('Plan Oro');
  });

  it('says how many files a value holds, never the ids, when the catalog does not know the field', () => {
    expect(valueText(row([uuid]), words)).toBe('1 archivos');
    expect(valueText(row([uuid, '1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed']), { yes: 'Sí', no: 'No' })).toBe('');
    expect(valueText(row(['planos', 'costos']), words)).toBe('planos, costos');
    expect(valueText(row([uuid, 'planos']), words)).toContain('planos');
  });

  it('treats an empty list as missing only for a FILE field; any other type keeps it as before', () => {
    const files = aField({ id: 'f6', key: 'plans', label: 'Planos', type: 'FILE', required: true } as never);
    const multi = aField({ id: 'f7', key: 'modules', label: 'Módulos', type: 'MULTI_SELECT', options: [{ value: 'a', label: 'A' }] });
    const cat = aCatalog([files, multi], []);
    const stored: TicketCustomFieldValue[] = [{ fieldId: 'f6', key: 'plans', fill: 'MANUAL', value: [] }, { fieldId: 'f7', key: 'modules', fill: 'MANUAL', value: [] }];
    const view = ticketFieldsView(stored, cat, topics, null);
    expect(view.applicable.find((r) => r.key === 'plans')?.value).toBeUndefined();
    expect(view.applicable.find((r) => r.key === 'modules')?.value).toEqual(stored[1]);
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

// ADR-0118 §7, §8, §10: a list of site options is corrected by typing its value and its label; a context value is never in «Campos».
describe('site options and context on a ticket', () => {
  const site = aField({ id: 'h1', key: 'obra', label: 'Obra afectada', type: 'SELECT', fill: 'SUGGESTED', source: 'HOST' });
  const plan = aField({ id: 'c1', key: 'plan', label: 'Plan', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false });
  const env = aField({ id: 'c2', key: 'env', label: 'Ambiente', type: 'SELECT', fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false, options: [{ value: 'prod', label: 'Producción' }] });
  const siteCatalog = aCatalog([site, plan, env]);
  const siteValues: TicketCustomFieldValue[] = [
    { fieldId: 'h1', key: 'obra', type: 'SELECT', fill: 'SUGGESTED', value: 'prj_123', label: 'Obra Las Condes' },
    { fieldId: 'c1', key: 'plan', type: 'TEXT', fill: 'CONTEXT', trust: 'TOKEN', value: 'Pro' },
    { fieldId: 'c2', key: 'env', type: 'SELECT', fill: 'CONTEXT', trust: 'PAGE', value: 'prod', label: 'Producción' },
    { fieldId: 'c9', key: 'gone', type: 'NUMBER', fill: 'CONTEXT', trust: 'PAGE', value: 3 },
  ];

  it('shows a list of site options among the fields and keeps every context value out of them', () => {
    const view = ticketFieldsView(siteValues, siteCatalog, topics, null);
    expect(view.applicable.map((row) => row.key)).toEqual(['obra']);
    expect(view.notApplicable).toEqual([]);
    expect(ticketFieldsView(siteValues, undefined, topics, null).applicable.map((row) => row.key)).toEqual(['obra']);
  });

  it('reads the context values by their field label and with how they arrived', () => {
    expect(contextValueRows(siteValues, siteCatalog)).toEqual([
      { fieldId: 'c1', key: 'plan', label: 'Plan', text: 'Pro', trust: 'TOKEN' },
      { fieldId: 'c2', key: 'env', label: 'Ambiente', text: 'Producción', trust: 'PAGE' },
      { fieldId: 'c9', key: 'gone', label: 'gone', text: '3', trust: 'PAGE' },
    ]);
    expect(contextValueRows(siteValues, undefined).map((row) => row.label)).toEqual(['plan', 'env', 'gone']);
  });

  it('corrects a value of site options with its value and its label, or clears it', () => {
    const [row] = ticketFieldsView(siteValues, siteCatalog, topics, null).applicable;
    expect(inputOf(row!)).toEqual({ value: 'prj_123', label: 'Obra Las Condes' });
    expect(changedValues([row!], { obra: { value: 'prj_123', label: 'Obra Las Condes' } })).toEqual({ values: {}, problems: {} });
    expect(changedValues([row!], { obra: { value: ' prj_9 ', label: ' Obra Ñuñoa ' } })).toEqual({ values: { obra: { value: 'prj_9', label: 'Obra Ñuñoa' } }, problems: {} });
    expect(changedValues([row!], { obra: { value: '', label: '' } })).toEqual({ values: { obra: null }, problems: {} });
    expect(changedValues([row!], { obra: { value: 'prj_9', label: '' } }).problems).toEqual({ obra: 'EMPTY' });
    expect(changedValues([row!], { obra: { value: 'x'.repeat(101), label: 'X' } }).problems).toEqual({ obra: 'TOO_LONG' });
  });
});

// ADR-0118 §2, Q8: a MULTI_SELECT is a list of options; a list of site options is corrected as a list of values and labels.
describe('MULTI_SELECT values on a ticket', () => {
  const modules = aField({ id: 'm1', key: 'modules', label: 'Módulos', type: 'MULTI_SELECT', options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }, { value: 'ventas', label: 'Ventas' }] });
  const sites = aField({ id: 'm2', key: 'sites', label: 'Obras', type: 'MULTI_SELECT', source: 'HOST' });
  const multiCatalog = aCatalog([modules, sites]);
  const multiValues: TicketCustomFieldValue[] = [
    { fieldId: 'm1', key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['ventas', 'planos'], label: ['Ventas', 'Planos'] },
    { fieldId: 'm2', key: 'sites', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['prj_1', 'prj_2'], label: ['Obra Las Condes', 'Edificio Ñuñoa'] },
  ];
  const [modulesRow, sitesRow] = ticketFieldsView(multiValues, multiCatalog, topics, null).applicable;

  it('reads the labels kept, in their order', () => {
    expect(valueText(modulesRow!, { yes: 'Sí', no: 'No' })).toBe('Ventas, Planos');
    expect(valueText(sitesRow!, { yes: 'Sí', no: 'No' })).toBe('Obra Las Condes, Edificio Ñuñoa');
  });

  it('edits a list of fixed options as the options checked, sending the new list, nothing for the same one and null for none', () => {
    expect(inputOf(modulesRow!)).toEqual(['ventas', 'planos']);
    expect(changedValues([modulesRow!], { modules: ['ventas', 'planos'] })).toEqual({ values: {}, problems: {} });
    expect(changedValues([modulesRow!], { modules: ['planos', 'costos'] })).toEqual({ values: { modules: ['planos', 'costos'] }, problems: {} });
    expect(changedValues([modulesRow!], { modules: [] })).toEqual({ values: { modules: null }, problems: {} });
  });

  it('corrects a list of site options as values and labels, leaving out the empty lines, and says what it refuses', () => {
    expect(inputOf(sitesRow!)).toEqual([{ value: 'prj_1', label: 'Obra Las Condes' }, { value: 'prj_2', label: 'Edificio Ñuñoa' }]);
    expect(changedValues([sitesRow!], { sites: [{ value: 'prj_1', label: 'Obra Las Condes' }, { value: 'prj_2', label: 'Edificio Ñuñoa' }] })).toEqual({ values: {}, problems: {} });
    expect(changedValues([sitesRow!], { sites: [{ value: ' prj_1 ', label: 'Obra Las Condes (norte)' }, { value: '', label: '' }, { value: 'prj_9', label: 'Obra nueva' }] })).toEqual({
      values: { sites: [{ value: 'prj_1', label: 'Obra Las Condes (norte)' }, { value: 'prj_9', label: 'Obra nueva' }] },
      problems: {},
    });
    expect(changedValues([sitesRow!], { sites: [{ value: '', label: '' }] })).toEqual({ values: { sites: null }, problems: {} });
    expect(changedValues([sitesRow!], { sites: [{ value: 'prj_1', label: '' }] }).problems).toEqual({ sites: 'EMPTY' });
    expect(changedValues([sitesRow!], { sites: [{ value: 'prj_1', label: 'A' }, { value: 'prj_1', label: 'B' }] }).problems).toEqual({ sites: 'TYPE' });
  });
});

describe('a FILE field on a ticket (ADR-0143 §4, §8)', () => {
  const plans = aField({ id: 'f6', key: 'plans', label: 'Planos', type: 'FILE', maxFiles: 2, defaultRule: 'REQUIRED' });
  const withFiles = aCatalog([plans]);
  const filled: TicketCustomFieldValue = { fieldId: 'f6', key: 'plans', fill: 'MANUAL', value: ['x1', 'x2'], files: [] };

  it('says its value as a count of files, never the ids', () => {
    const [row] = ticketFieldsView([filled], withFiles, topics, null).applicable;
    expect(valueText(row!, { yes: 'Sí', no: 'No', files: (count) => `${count} archivos` })).toBe('2 archivos');
    expect(valueText(row!, { yes: 'Sí', no: 'No' })).toBe('');
  });

  it('flags a required FILE field without files as missing, an emptied list included', () => {
    expect(ticketFieldsView([], withFiles, topics, null).missing.map((row) => row.key)).toEqual(['plans']);
    expect(ticketFieldsView([{ ...filled, value: [] }], withFiles, topics, null).missing.map((row) => row.key)).toEqual(['plans']);
    expect(ticketFieldsView([filled], withFiles, topics, null).missing).toEqual([]);
  });

  it('edits the full list of ids: sends the list without the one taken out, and null for an emptied field', () => {
    const [row] = ticketFieldsView([filled], withFiles, topics, null).applicable;
    expect(inputOf(row!)).toEqual(['x1', 'x2']);
    expect(changedValues([row!], { plans: ['x2'] }).values).toEqual({ plans: ['x2'] });
    expect(changedValues([row!], { plans: [] }).values).toEqual({ plans: null });
    expect(changedValues([row!], { plans: ['x1', 'x2'] }).values).toEqual({});
    expect(changedValues([row!], { plans: ['x1', 'x2', 'x3'] }).problems).toEqual({ plans: 'TOO_LONG' });
  });
});
