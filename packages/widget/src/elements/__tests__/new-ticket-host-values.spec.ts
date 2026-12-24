import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CustomerForm } from '@tasuke/sdk';
import '../new-ticket.js';
import type { TasukeNewTicket } from '../new-ticket.js';
import { ids, mount, respond, settle, shadow, stubApi, text } from './support.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const systemContext = expect.objectContaining({ widgetVersion: 'dev' });

const [incident, billing] = ['0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e01', '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e03'];
const f = {
  project: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f01',
  platform: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f02',
  module: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f03',
  urgent: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f04',
  seats: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f05',
  since: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f06',
  plan: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f07',
};
type FormField = CustomerForm['fields'][number];
const field = (id: string, key: string, label: string, type: FormField['type'], more: Partial<FormField> = {}): FormField => ({
  id,
  key,
  label,
  help: null,
  type,
  fill: 'MANUAL',
  source: 'STATIC',
  options: [],
  defaultRule: 'OPTIONAL',
  visibleToCustomer: true,
  condition: null,
  ...more,
});

/**
 * ADR-0118 §7: «Obra» a SUGGESTED HOST SELECT whose options `GET /v1/me/form` filled in from the customer's token, «Plataforma» a MANUAL static SELECT, «Módulo» a
 * SUGGESTED TEXT shown only under «Incidencia técnica», «Urgente», «Puestos» and «Desde» MANUAL. «Plan» is a CONTEXT field: the form never lists one, and should a
 * server list it, the widget still never shows or fills it.
 */
const form: CustomerForm = {
  fields: [
    field(f.project, 'projectId', 'Obra', 'SELECT', { fill: 'SUGGESTED', source: 'HOST', options: [{ value: 'prj_123', label: 'Obra Las Condes' }, { value: 'prj_456', label: 'Edificio Ñuñoa' }] }),
    field(f.platform, 'platform', 'Plataforma', 'SELECT', { options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] }),
    field(f.module, 'module', 'Módulo', 'TEXT', { fill: 'SUGGESTED', defaultRule: 'HIDDEN' }),
    field(f.urgent, 'urgent', 'Urgente', 'CHECKBOX'),
    field(f.seats, 'seats', 'Puestos', 'NUMBER'),
    field(f.since, 'since', 'Desde', 'DATE'),
    field(f.plan, 'plan', 'Plan', 'TEXT', { fill: 'CONTEXT' as FormField['fill'] }),
  ],
  topics: [
    { topicId: incident, parentTopicId: null, fieldRules: [{ fieldId: f.module, rule: 'OPTIONAL' }] },
    { topicId: billing, parentTopicId: null, fieldRules: [] },
  ],
  suggestsArticles: false,
};
const topics = {
  items: [
    { id: incident, name: 'Incidencia técnica', parentTopicId: null, depth: 1 },
    { id: billing, name: 'Facturación', parentTopicId: null, depth: 1 },
  ],
};
const opened = respond.json({ id: ids.a, number: 'OBR-9' }, 201);

const root = (element: TasukeNewTicket) => shadow(element);
const control = (element: TasukeNewTicket, key: string) => root(element).querySelector<HTMLInputElement & HTMLSelectElement>(`#cf-${key}`);
const shownKeys = (element: TasukeNewTicket) => [...root(element).querySelectorAll('[part~="custom-field"]')].map((node) => (node.getAttribute('part') ?? '').split(' ').find((part) => part.startsWith('custom-field-'))?.slice('custom-field-'.length));
async function type(element: TasukeNewTicket, key: string, value: string): Promise<void> {
  const input = control(element, key);
  if (input === null) throw new Error(`no control for ${key}`);
  input.value = value;
  input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input'));
  await settle(element);
}
async function chooseTopic(element: TasukeNewTicket, topicId: string): Promise<void> {
  const select = root(element).querySelector<HTMLSelectElement>('[part~="topic-1"]') as HTMLSelectElement;
  select.value = topicId;
  select.dispatchEvent(new Event('change'));
  await settle(element);
}
async function write(element: TasukeNewTicket, message: string): Promise<void> {
  const box = root(element).querySelector<HTMLTextAreaElement>('#message') as HTMLTextAreaElement;
  box.value = message;
  box.dispatchEvent(new Event('input'));
  await settle(element);
}
async function submit(element: TasukeNewTicket): Promise<void> {
  root(element).querySelector<HTMLButtonElement>('[part~="submit"]')?.click();
  await settle(element);
}
const posted = (api: ReturnType<typeof stubApi>) => api.calls.filter((call) => call.method === 'POST').map((call) => call.body);
const withForm = (more: Record<string, ReturnType<typeof respond.json>> = {}) => stubApi({ 'GET /v1/me/topics': respond.json(topics), 'GET /v1/me/form': respond.json(form), 'POST /v1/tickets': opened, ...more });
const checked = (element: TasukeNewTicket, key: string) => root(element).querySelector<HTMLInputElement>(`#cf-${key}`)?.checked;
/**
 * The option a SELECT renders as chosen. happy-dom does not apply a select's `value` set before Lit inserts its options (a browser does, through the options'
 * `selected` attribute, which the Playwright spec covers), so a select is read by that attribute here.
 */
const chosen = (element: TasukeNewTicket, key: string) => control(element, key)?.querySelector('option[selected]')?.getAttribute('value') ?? '';

describe('<tasuke-new-ticket> values the host suggests (ADR-0118 §7, attribute field-values, setFieldValues)', () => {
  it('renders a HOST field as a select of the options the form brought, and a SUGGESTED one like a MANUAL one', async () => {
    withForm();
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    expect(shownKeys(element)).toEqual(['projectId', 'platform', 'urgent', 'seats', 'since']); // never the CONTEXT field
    expect(control(element, 'projectId')?.tagName).toBe('SELECT');
    expect([...(control(element, 'projectId')?.options ?? [])].map((option) => option.text)).toEqual(['Elige una opción', 'Obra Las Condes', 'Edificio Ñuñoa']);
    await chooseTopic(element, incident);
    expect(control(element, 'module')?.type).toBe('text');
    expect(text(root(element).querySelector('label[for="cf-module"]'))).toBe('Módulo (opcional)');
  });

  it('preselects the fields of the form it names, which the customer sees, can change, and sends', async () => {
    const api = withForm();
    const values = { projectId: 'prj_456', platform: 'app', urgent: true, seats: 12, since: '2026-11-02' };
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'field-values': JSON.stringify(values) });
    expect(chosen(element, 'projectId')).toBe('prj_456');
    expect(chosen(element, 'platform')).toBe('app');
    expect(checked(element, 'urgent')).toBe(true);
    expect(control(element, 'seats')?.value).toBe('12');
    expect(control(element, 'since')?.value).toBe('2026-11-02');
    await type(element, 'platform', 'web');
    await write(element, 'No sincroniza');
    await submit(element);
    expect(posted(api)).toEqual([{ body: 'No sincroniza', systemContext, customFields: { projectId: 'prj_456', platform: 'web', urgent: true, seats: 12, since: '2026-11-02' } }]);
  });

  it('ignores, silently, unknown keys, CONTEXT fields, and values that do not fit their field (an option the token did not sign, a wrong type, a day off the calendar)', async () => {
    const api = withForm();
    const values = { projectId: 'prj_999', platform: 7, seats: '12', since: '2026-02-30', urgent: 'yes', plan: 'Enterprise', nickname: 'Ana' };
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'field-values': JSON.stringify(values) });
    expect(shownKeys(element)).toEqual(['projectId', 'platform', 'urgent', 'seats', 'since']);
    for (const key of ['projectId', 'platform']) expect(chosen(element, key), key).toBe('');
    for (const key of ['seats', 'since']) expect(control(element, key)?.value, key).toBe('');
    expect(checked(element, 'urgent')).toBe(false);
    expect(root(element).textContent).not.toContain('Enterprise');
    await write(element, 'Hola');
    await submit(element);
    expect(posted(api)).toEqual([{ body: 'Hola', systemContext }]);
  });

  it('preselects a field when the topic shows it', async () => {
    const api = withForm();
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'field-values': JSON.stringify({ module: 'Planos' }) });
    expect(shownKeys(element)).not.toContain('module');
    await chooseTopic(element, incident);
    expect(control(element, 'module')?.value).toBe('Planos');
    await write(element, 'Hola');
    await submit(element);
    expect(posted(api)).toEqual([{ body: 'Hola', topicId: incident, systemContext, customFields: { module: 'Planos' } }]);
  });

  it('follows setFieldValues on the fields the customer has not changed, and keeps what the customer chose', async () => {
    const api = withForm();
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'field-values': JSON.stringify({ projectId: 'prj_123', platform: 'web' }) });
    await type(element, 'platform', 'app');
    element.setFieldValues({ projectId: 'prj_456', platform: 'web' }); // a single-page application moved to another project
    await settle(element);
    expect(chosen(element, 'projectId')).toBe('prj_456');
    expect(chosen(element, 'platform')).toBe('app');
    element.setFieldValues({});
    await settle(element);
    expect(chosen(element, 'projectId')).toBe('');
    await write(element, 'Hola');
    await submit(element);
    expect(posted(api)).toEqual([{ body: 'Hola', systemContext, customFields: { platform: 'app' } }]);
  });

  it('lets the customer clear a preselected field', async () => {
    const api = withForm();
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'field-values': JSON.stringify({ projectId: 'prj_123' }) });
    await type(element, 'projectId', '');
    await write(element, 'Hola');
    await submit(element);
    expect(posted(api)).toEqual([{ body: 'Hola', systemContext }]);
  });

  it('preselects again on the empty form that follows a sent request', async () => {
    withForm();
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'field-values': JSON.stringify({ projectId: 'prj_123' }) });
    await type(element, 'projectId', 'prj_456');
    await write(element, 'Hola');
    await submit(element);
    root(element).querySelector<HTMLButtonElement>('[part~="home"]')?.click();
    await settle(element);
    expect(chosen(element, 'projectId')).toBe('prj_123');
  });

  it.each([['not JSON', '{projectId: prj_123'], ['an array', '["prj_123"]'], ['a string', '"prj_123"'], ['null', 'null']])('ignores a field-values that is %s', async (_, attribute) => {
    const api = withForm();
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'field-values': attribute });
    expect(chosen(element, 'projectId')).toBe('');
    await write(element, 'Hola');
    await submit(element);
    expect(posted(api)).toEqual([{ body: 'Hola', systemContext }]);
  });

  it('ignores a setFieldValues that is not an object', async () => {
    withForm();
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'field-values': JSON.stringify({ projectId: 'prj_123' }) });
    element.setFieldValues(['prj_456'] as unknown as Record<string, unknown>);
    await settle(element);
    expect(chosen(element, 'projectId')).toBe('');
  });
});

describe('<tasuke-new-ticket> context the page sends (ADR-0118 §8, attribute context, setContext)', () => {
  it('sends the context as the request\'s context, never showing it', async () => {
    const api = withForm();
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { context: JSON.stringify({ appVersion: '4.2.1', environment: 'production', build: 42 }) });
    expect(root(element).textContent).not.toContain('4.2.1');
    expect(root(element).textContent).not.toContain('production');
    await write(element, 'Hola');
    await submit(element);
    expect(posted(api)).toEqual([{ body: 'Hola', systemContext, context: { appVersion: '4.2.1', environment: 'production', build: 42 } }]);
  });

  it('sends what setContext last gave, read when the customer sends', async () => {
    const api = withForm();
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { context: JSON.stringify({ appVersion: '4.2.1' }) });
    await write(element, 'Hola');
    element.setContext({ appVersion: '4.2.2', module: 'planos' });
    await submit(element);
    expect(posted(api)).toEqual([{ body: 'Hola', systemContext, context: { appVersion: '4.2.2', module: 'planos' } }]);
  });

  it('keeps only what the API can take: text up to 200 characters and finite numbers, from the first 20 keys of up to 100 characters', async () => {
    const api = withForm();
    const many = Object.fromEntries(Array.from({ length: 25 }, (_, index) => [`k${String(index).padStart(2, '0')}`, index]));
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket');
    element.setContext({ long: 'x'.repeat(201), nested: { a: 1 }, list: [1], flag: true, none: null, [`${'k'.repeat(101)}`]: 'v', ok: 'y'.repeat(200), ...many });
    await write(element, 'Hola');
    await submit(element);
    const sent = (posted(api)[0] as { context: Record<string, unknown> }).context;
    expect(Object.keys(sent)).toHaveLength(20);
    expect(sent['ok']).toBe('y'.repeat(200));
    for (const dropped of ['long', 'nested', 'list', 'flag', 'none']) expect(sent, dropped).not.toHaveProperty(dropped);
  });

  it.each([['not JSON', '{appVersion: 4'], ['an array', '[1]']])('sends no context when the attribute is %s', async (_, attribute) => {
    const api = withForm();
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { context: attribute });
    await write(element, 'Hola');
    await submit(element);
    expect(posted(api)).toEqual([{ body: 'Hola', systemContext }]);
  });
});
