import { describe, expect, it } from 'vitest';
import type { Topic } from '@tasuke/sdk';
import { conditionChoices, controllerCandidates, dependentsOf, previewOf, ownRuleCount, rulesFor, subtopicWarnings, topicSummary } from '../form-rules';
import { aCatalog, aField } from './custom-field-fixtures';

const topic = (id: string, parentTopicId: string | null = null, archived = false): Topic => ({ id, name: id, productId: 'p', parentTopicId, depth: parentTopicId === null ? 1 : 2, archived });
// «Incidencia técnica» (tech) › «App» (tech-app); «Nueva obra» (new); «Facturación» (billing).
const topics = [topic('tech'), topic('tech-app', 'tech'), topic('new'), topic('billing'), topic('gone', null, true)];
const project = aField({ id: 'f1', key: 'projectId', label: 'Obra' });
const platform = aField({ id: 'f2', key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] });
const version = aField({ id: 'f3', key: 'appVersion', label: 'Versión', defaultRule: 'HIDDEN', condition: { fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' } });
const urgent = aField({ id: 'f4', key: 'urgent', label: 'Urgente', type: 'CHECKBOX' });
const catalog = aCatalog([project, platform, version, urgent], [
  { topicId: 'tech', fieldId: 'f1', rule: 'REQUIRED' },
  { topicId: 'new', fieldId: 'f1', rule: 'HIDDEN' },
]);

describe('the rules of a topic on the «Formulario» page (ADR-0118 §4-§5)', () => {
  it('says where each rule comes from: the topic, an ancestor or the field default', () => {
    expect(rulesFor(catalog, topics, 'tech').get('f1')).toMatchObject({ rule: 'REQUIRED', ruleSource: 'TOPIC', ruleTopicId: 'tech' });
    expect(rulesFor(catalog, topics, 'tech-app').get('f1')).toMatchObject({ rule: 'REQUIRED', ruleSource: 'INHERITED', ruleTopicId: 'tech' });
    expect(rulesFor(catalog, topics, 'billing').get('f1')).toMatchObject({ rule: 'OPTIONAL', ruleSource: 'DEFAULT', ruleTopicId: null });
    expect(rulesFor(catalog, topics, null).get('f1')).toMatchObject({ rule: 'OPTIONAL', ruleSource: 'DEFAULT' });
  });

  it('raises a field when the test values meet its condition', () => {
    expect(rulesFor(catalog, topics, 'tech', {}).get('f3')?.rule).toBe('HIDDEN');
    expect(rulesFor(catalog, topics, 'tech', { platform: 'app' }).get('f3')).toMatchObject({ rule: 'REQUIRED', raisedByCondition: true });
  });

  // ADR-0118 §7: the page reads a list of site options as the form of a product that sends them; a context field is never in the form (§8).
  it('gives a list of site options its rule and a context field none', () => {
    const host = aField({ id: 'h', key: 'projectId', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' });
    const context = aField({ id: 'c', key: 'plan', fill: 'CONTEXT', trust: 'TOKEN', visibleToCustomer: false });
    const rules = rulesFor(aCatalog([host, context]), topics, null);
    expect(rules.get('h')).toMatchObject({ rule: 'REQUIRED' });
    expect(rules.has('c')).toBe(false);
  });

  it('counts the visible and required fields of a topic before any condition', () => {
    expect(topicSummary(catalog, topics, 'tech')).toEqual({ visible: 3, required: 1 });
    expect(topicSummary(catalog, topics, 'new')).toEqual({ visible: 2, required: 0 });
  });
});

describe('the conditions between fields (ADR-0118 §5)', () => {
  it('offers lists and checkboxes as controllers, never the field itself', () => {
    expect(controllerCandidates(catalog, 'f2').map((field) => field.id)).toEqual(['f4']);
    expect(controllerCandidates(catalog, undefined).map((field) => field.id)).toEqual(['f2', 'f4']);
  });

  it('never offers a FILE field as a controller, but it may have a condition (ADR-0143 §1)', () => {
    const files = aField({ id: 'u', key: 'shots', type: 'FILE', maxFiles: 2, defaultRule: 'HIDDEN', condition: { fieldId: 'f2', values: ['app'], raiseTo: 'REQUIRED' } });
    expect(controllerCandidates(aCatalog([platform, files]), undefined).map((field) => field.id)).toEqual(['f2']);
    expect(rulesFor(aCatalog([platform, files]), topics, null, { platform: 'app' }).get('u')?.rule).toBe('REQUIRED');
  });

  it('counts a required FILE field as missing in the preview, which holds no files', () => {
    const files = aField({ id: 'u', key: 'shots', type: 'FILE', maxFiles: 2, defaultRule: 'REQUIRED' });
    expect(previewOf(aCatalog([files]), topics, null, {}).missing).toEqual([files]);
    expect(previewOf(aCatalog([{ ...files, defaultRule: 'OPTIONAL' }]), topics, null, {}).missing).toEqual([]);
  });

  it('offers a suggested list too, never one of site options or a context field (F3)', () => {
    const suggested = aField({ id: 's', key: 'module', type: 'SELECT', fill: 'SUGGESTED', options: [{ value: 'a', label: 'A' }] });
    const host = aField({ id: 'h', key: 'projectId', type: 'SELECT', source: 'HOST' });
    const context = aField({ id: 'c', key: 'env', type: 'SELECT', fill: 'CONTEXT', trust: 'PAGE', visibleToCustomer: false, options: [{ value: 'prod', label: 'Producción' }] });
    expect(controllerCandidates(aCatalog([suggested, host, context, urgent]), undefined).map((field) => field.id)).toEqual(['s', 'f4']);
  });

  it('offers a MULTI_SELECT of fixed options as a controller, never one of site options (Q8)', () => {
    const modules = aField({ id: 'm', key: 'modules', type: 'MULTI_SELECT', options: [{ value: 'planos', label: 'Planos' }] });
    const sites = aField({ id: 'ms', key: 'sites', type: 'MULTI_SELECT', source: 'HOST' });
    expect(controllerCandidates(aCatalog([modules, sites, urgent]), undefined).map((field) => field.id)).toEqual(['m', 'f4']);
    expect(conditionChoices(modules, { ticked: 'Marcada', notTicked: 'Sin marcar' })).toEqual([{ value: 'planos', label: 'Planos' }]);
  });

  it('previews a MULTI_SELECT: a dependent shows when the list contains its option, and a required one needs at least one option (Q8)', () => {
    const modules = aField({ id: 'm', key: 'modules', type: 'MULTI_SELECT', defaultRule: 'REQUIRED', options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }] });
    const sheet = aField({ id: 's', key: 'sheet', defaultRule: 'HIDDEN', condition: { fieldId: 'm', values: ['planos'], raiseTo: 'OPTIONAL' } });
    const multi = aCatalog([modules, sheet]);
    expect(previewOf(multi, topics, null, {}).missing.map((field) => field.key)).toEqual(['modules']);
    expect(previewOf(multi, topics, null, { modules: [] }).missing.map((field) => field.key)).toEqual(['modules']);
    expect(previewOf(multi, topics, null, { modules: ['costos'] }).visible.map(({ field }) => field.key)).toEqual(['modules']);
    const contains = previewOf(multi, topics, null, { modules: ['costos', 'planos'] });
    expect([contains.visible.map(({ field }) => field.key), contains.missing]).toEqual([['modules', 'sheet'], []]);
  });

  it('compares the options of a list or ticked and not ticked for a checkbox', () => {
    const words = { ticked: 'Marcada', notTicked: 'Sin marcar' };
    expect(conditionChoices(platform, words)).toEqual([{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }]);
    expect(conditionChoices(urgent, words)).toEqual([{ value: 'true', label: 'Marcada' }, { value: 'false', label: 'Sin marcar' }]);
  });

  it('knows the fields a controller raises', () => {
    expect(dependentsOf(catalog, 'f2').map((field) => field.id)).toEqual(['f3']);
    expect(dependentsOf(catalog, 'f1')).toEqual([]);
  });
});

describe('the subtopic warning (ADR-0118 §1, §9)', () => {
  it('names the topic under which alone a controlling list is seen', () => {
    const hiddenPlatform = { ...platform, defaultRule: 'HIDDEN' as const };
    const only = aCatalog([hiddenPlatform, version], [{ topicId: 'tech', fieldId: 'f2', rule: 'OPTIONAL' }]);
    expect(subtopicWarnings(only, topics).map(({ field, topic: under }) => [field.key, under.id])).toEqual([['platform', 'tech']]);
  });

  it('says nothing of a list seen under several topics, seen without a topic, or controlling nothing', () => {
    const hiddenPlatform = { ...platform, defaultRule: 'HIDDEN' as const };
    const two = aCatalog([hiddenPlatform, version], [{ topicId: 'tech', fieldId: 'f2', rule: 'OPTIONAL' }, { topicId: 'billing', fieldId: 'f2', rule: 'OPTIONAL' }]);
    expect(subtopicWarnings(two, topics)).toEqual([]);
    expect(subtopicWarnings(aCatalog([platform, version]), topics)).toEqual([]);
    expect(subtopicWarnings(aCatalog([hiddenPlatform], [{ topicId: 'tech', fieldId: 'f2', rule: 'OPTIONAL' }]), topics)).toEqual([]);
  });
});

describe('the preview of the form (ADR-0118 §9)', () => {
  it('shows the visible fields and says which required ones still miss a valid value', () => {
    const empty = previewOf(catalog, topics, 'tech', {});
    expect(empty.visible.map(({ field }) => field.key)).toEqual(['projectId', 'platform', 'urgent']);
    expect(empty.missing.map((field) => field.key)).toEqual(['projectId']);
    const app = previewOf(catalog, topics, 'tech', { projectId: 'Las Condes', platform: 'app' });
    expect(app.visible.map(({ field }) => field.key)).toEqual(['projectId', 'platform', 'appVersion', 'urgent']);
    expect(app.missing.map((field) => field.key)).toEqual(['appVersion']);
    expect(previewOf(catalog, topics, 'tech', { projectId: '   ', platform: 'web' }).missing.map((field) => field.key)).toEqual(['projectId']);
  });
});

describe('the preview of a list of site options (ADR-0118 §7, §9)', () => {
  it('offers the test options and takes only one of them', () => {
    const host = aField({ id: 'h', key: 'projectId', label: 'Obra', type: 'SELECT', source: 'HOST', defaultRule: 'REQUIRED' });
    const samples = { projectId: [{ value: 'sample-1', label: 'Opción 1' }] };
    const hostCatalog = aCatalog([host]);
    expect(previewOf(hostCatalog, topics, null, {}, samples).missing.map((field) => field.key)).toEqual(['projectId']);
    expect(previewOf(hostCatalog, topics, null, { projectId: 'sample-1' }, samples).missing).toEqual([]);
    expect(previewOf(hostCatalog, topics, null, { projectId: 'other' }, samples).missing.map((field) => field.key)).toEqual(['projectId']);
    expect(previewOf(hostCatalog, topics, null, {}, {}).visible).toEqual([]);
  });
});

describe('the rules a topic fixes itself (ADR-0152 §6)', () => {
  const one = aField({ id: 'f1', key: 'a', label: 'A' });
  const two = aField({ id: 'f2', key: 'b', label: 'B' });
  const catalog = aCatalog([one, two], [
    { topicId: 't1', fieldId: 'f1', rule: 'REQUIRED' },
    { topicId: 't1', fieldId: 'f2', rule: 'HIDDEN' },
    { topicId: 't2', fieldId: 'f1', rule: 'HIDDEN' },
  ]);

  it('counts only the rules of that topic, none for a topic without rules or for the base form', () => {
    expect(ownRuleCount(catalog, 't1')).toBe(2);
    expect(ownRuleCount(catalog, 't2')).toBe(1);
    expect(ownRuleCount(catalog, 't3')).toBe(0);
    expect(ownRuleCount(catalog, null)).toBe(0);
  });
});
