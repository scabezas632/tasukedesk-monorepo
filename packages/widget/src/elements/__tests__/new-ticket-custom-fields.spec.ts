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

const [incident, login, billing] = ['0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e01', '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e02', '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1e03'];
const f = {
  project: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f01',
  platform: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f02',
  version: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f03',
  urgent: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f04',
  seats: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f05',
  since: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f06',
};
const field = (id: string, key: string, label: string, type: CustomerForm['fields'][number]['type'], more: Partial<CustomerForm['fields'][number]> = {}): CustomerForm['fields'][number] => ({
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
 * The pilot's form (ADR-0118 §4-§5): «Obra» optional and required under «Incidencia técnica» (and «Login» under it, by inheritance), «Plataforma» a SELECT, «Versión
 * de la app» hidden unless the platform is the mobile app, then required; «Urgente» a CHECKBOX, «Puestos» a NUMBER and «Desde» a DATE, all optional.
 */
const form: CustomerForm = {
  fields: [
    field(f.project, 'projectId', 'Obra', 'TEXT', { help: 'El nombre de la obra afectada.' }),
    field(f.platform, 'platform', 'Plataforma', 'SELECT', { options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] }),
    field(f.version, 'appVersion', 'Versión de la app', 'TEXT', { defaultRule: 'HIDDEN', condition: { fieldId: f.platform, values: ['app'], raiseTo: 'REQUIRED' } }),
    field(f.urgent, 'urgent', 'Urgente', 'CHECKBOX'),
    field(f.seats, 'seats', 'Puestos', 'NUMBER'),
    field(f.since, 'since', 'Desde', 'DATE', { defaultRule: 'HIDDEN' }),
  ],
  topics: [
    { topicId: incident, parentTopicId: null, fieldRules: [{ fieldId: f.project, rule: 'REQUIRED' }, { fieldId: f.since, rule: 'OPTIONAL' }] },
    { topicId: login, parentTopicId: incident, fieldRules: [] },
    { topicId: billing, parentTopicId: null, fieldRules: [{ fieldId: f.project, rule: 'HIDDEN' }] },
  ],
  suggestsArticles: false,
};
const topics = {
  items: [
    { id: incident, name: 'Incidencia técnica', parentTopicId: null, depth: 1 },
    { id: billing, name: 'Facturación', parentTopicId: null, depth: 1 },
    { id: login, name: 'Login', parentTopicId: incident, depth: 2 },
  ],
};
const opened = respond.json({ id: ids.a, number: 'OBR-9' }, 201);

const root = (element: TasukeNewTicket) => shadow(element);
const shownKeys = (element: TasukeNewTicket) => [...root(element).querySelectorAll('[part~="custom-field"]')].map((node) => (node.getAttribute('part') ?? '').split(' ').find((part) => part.startsWith('custom-field-'))?.slice('custom-field-'.length));
const control = (element: TasukeNewTicket, key: string) => root(element).querySelector<HTMLInputElement & HTMLSelectElement>(`#cf-${key}`);
async function type(element: TasukeNewTicket, key: string, value: string): Promise<void> {
  const input = control(element, key);
  if (input === null) throw new Error(`no control for ${key}`);
  input.value = value;
  input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input'));
  await settle(element);
}
async function answer(element: TasukeNewTicket, key: string, yes: boolean): Promise<void> {
  const radio = root(element).querySelector<HTMLInputElement>(yes ? `#cf-${key}` : `#cf-${key}-no`);
  if (radio === null) throw new Error(`no answer for ${key}`);
  radio.checked = true;
  radio.dispatchEvent(new Event('change'));
  await settle(element);
}
async function chooseTopic(element: TasukeNewTicket, level: number, topicId: string): Promise<void> {
  const select = root(element).querySelector<HTMLSelectElement>(`[part~="topic-${level}"]`) as HTMLSelectElement;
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
const product = () => mount<TasukeNewTicket>('tasuke-new-ticket');
const posted = (api: ReturnType<typeof stubApi>) => api.calls.filter((call) => call.method === 'POST').map((call) => call.body);

describe('<tasuke-new-ticket> custom fields (ADR-0118 §4-§5, §10)', () => {
  it('shows the fields of the form after the topic and before the subject, in catalog order, labelled, with their help and mark', async () => {
    const api = stubApi({ 'GET /v1/me/topics': respond.json(topics), 'GET /v1/me/form': respond.json(form) });
    const element = await product();
    expect(api.calls.map((call) => call.path)).toContain('/v1/me/form');
    const cards = [...root(element).querySelectorAll('form > section')].map((section) => section.getAttribute('part'));
    expect(cards).toEqual(['topic-card', 'custom-fields', 'message-card']);
    expect(shownKeys(element)).toEqual(['projectId', 'platform', 'urgent', 'seats']); // the hidden ones are not there
    expect(text(root(element).querySelector('label[for="cf-projectId"]'))).toBe('Obra (opcional)');
    expect(control(element, 'projectId')?.getAttribute('aria-describedby')).toBe('cf-projectId-hint cf-projectId-error');
    expect(text(root(element).querySelector('#cf-projectId-hint'))).toBe('El nombre de la obra afectada.');
    expect([...(control(element, 'platform')?.options ?? [])].map((option) => option.text)).toEqual(['Elige una opción', 'Web', 'App móvil']);
    expect(text(root(element).querySelector('[part~="custom-field-urgent"] legend'))).toBe('Urgente (opcional)');
    expect([...root(element).querySelectorAll('[part~="custom-field-urgent"] label')].map(text)).toEqual(['Sí', 'No']);
    expect(control(element, 'seats')?.type).toBe('number');
  });

  it('works the form out again on every topic and value change: rules by the nearest topic, a condition that raises', async () => {
    stubApi({ 'GET /v1/me/topics': respond.json(topics), 'GET /v1/me/form': respond.json(form) });
    const element = await product();
    await chooseTopic(element, 1, incident);
    expect(shownKeys(element)).toEqual(['projectId', 'platform', 'urgent', 'seats', 'since']);
    expect(text(root(element).querySelector('label[for="cf-projectId"]'))).toBe('Obra (obligatorio)');
    expect(control(element, 'projectId')?.required).toBe(true);
    expect(control(element, 'since')?.type).toBe('date');
    await chooseTopic(element, 2, login); // inherits «Incidencia técnica»
    expect(text(root(element).querySelector('label[for="cf-projectId"]'))).toBe('Obra (obligatorio)');
    await type(element, 'platform', 'app');
    expect(shownKeys(element)).toEqual(['projectId', 'platform', 'appVersion', 'urgent', 'seats', 'since']);
    expect(text(root(element).querySelector('label[for="cf-appVersion"]'))).toBe('Versión de la app (obligatorio)');
    await chooseTopic(element, 1, billing);
    expect(shownKeys(element)).toEqual(['platform', 'appVersion', 'urgent', 'seats']);
  });

  it('sends the values of the fields shown, as the API types them, and never one of a field that hid', async () => {
    const api = stubApi({ 'GET /v1/me/topics': respond.json(topics), 'GET /v1/me/form': respond.json(form), 'POST /v1/tickets': opened });
    const element = await product();
    await chooseTopic(element, 1, incident);
    await type(element, 'projectId', '  Obra Las Condes ');
    await type(element, 'platform', 'app');
    await type(element, 'appVersion', '2.3.1');
    await answer(element, 'urgent', false);
    await type(element, 'seats', '12');
    await type(element, 'since', '2026-11-02');
    await type(element, 'platform', 'web'); // «Versión de la app» hides again: what was written there stays out
    await write(element, 'No sincroniza');
    await submit(element);
    expect(posted(api)).toEqual([
      { body: 'No sincroniza', topicId: incident, systemContext, customFields: { projectId: 'Obra Las Condes', platform: 'web', urgent: false, seats: 12, since: '2026-11-02' } },
    ]);
  });

  it('sends no custom fields when none was filled', async () => {
    const api = stubApi({ 'GET /v1/me/form': respond.json(form), 'POST /v1/tickets': opened });
    const element = await product();
    await write(element, 'Hola');
    await submit(element);
    expect(posted(api)).toEqual([{ body: 'Hola', systemContext }]);
  });

  // The controls take only what fits (a date input keeps only a calendar day, a number input only a number): what is left to ask is a required field.
  it('asks for a required field beside it, with focus on it, sending nothing', async () => {
    const api = stubApi({ 'GET /v1/me/topics': respond.json(topics), 'GET /v1/me/form': respond.json(form), 'POST /v1/tickets': opened });
    const element = await product();
    await chooseTopic(element, 1, incident);
    await write(element, 'Hola');
    await submit(element);
    expect(posted(api)).toEqual([]);
    expect(control(element, 'projectId')?.getAttribute('aria-invalid')).toBe('true');
    expect(text(root(element).querySelector('#cf-projectId-error'))).toBe('Completa este dato para enviar la consulta.');
    expect(control(element, 'platform')?.getAttribute('aria-invalid')).toBe('false'); // optional and empty
    expect(root(element).activeElement).toBe(control(element, 'projectId'));
    await type(element, 'projectId', 'Obra Las Condes'); // writing clears its error
    expect(control(element, 'projectId')?.getAttribute('aria-invalid')).toBe('false');
  });

  it('puts the refusals of the API beside the fields they name, and says one it does not show for the whole form', async () => {
    const refused = (customFieldErrors: unknown[]) => respond.problem(422, 'CUSTOM_FIELD_INVALID', { customFieldErrors });
    const api = stubApi({
      'GET /v1/me/form': respond.json(form),
      'POST /v1/tickets': [refused([{ key: 'projectId', reason: 'TOO_LONG' }]), refused([{ key: 'appVersion', reason: 'REQUIRED' }])],
    });
    const element = await product();
    await type(element, 'projectId', 'Obra');
    await write(element, 'Hola');
    await submit(element);
    expect(text(root(element).querySelector('#cf-projectId-error'))).toBe('Puede tener hasta 500 caracteres.');
    expect(root(element).activeElement).toBe(control(element, 'projectId'));
    expect(text(root(element).querySelector('[role="alert"]'))).toBe('');
    await submit(element);
    expect(text(root(element).querySelector('[role="alert"]'))).toBe('Revisa los datos de tu consulta e inténtalo otra vez.');
    expect(api.calls.filter((call) => call.path === '/v1/me/form')).toHaveLength(2); // read again: it may have changed
    expect(control(element, 'projectId')?.value).toBe('Obra');
  });

  it('shows no fields when the form cannot be read, and the request still goes', async () => {
    const api = stubApi({ 'GET /v1/me/form': respond.problem(503, 'CUSTOMER_IDENTITY_UNAVAILABLE'), 'POST /v1/tickets': opened });
    const element = await product();
    expect(root(element).querySelector('[part~="custom-fields"]')).toBeNull();
    expect(text(root(element).querySelector('[role="alert"]'))).toBe('');
    await write(element, 'Hola');
    await submit(element);
    expect(posted(api)).toEqual([{ body: 'Hola', systemContext }]);
  });

  describe('a MULTI_SELECT (ADR-0118 §2, Q8)', () => {
    const m = { modules: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f07', sheet: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f08' };
    const multiForm: CustomerForm = {
      fields: [
        field(m.modules, 'modules', 'Módulos', 'MULTI_SELECT', { help: 'Todos los que fallan.', options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }, { value: 'ventas', label: 'Ventas' }] }),
        field(m.sheet, 'sheet', 'Lámina', 'TEXT', { defaultRule: 'HIDDEN', condition: { fieldId: m.modules, values: ['planos'], raiseTo: 'REQUIRED' } }),
      ],
      topics: [{ topicId: incident, parentTopicId: null, fieldRules: [{ fieldId: m.modules, rule: 'REQUIRED' }] }],
      suggestsArticles: false,
    };
    const boxes = (element: TasukeNewTicket) => [...root(element).querySelectorAll<HTMLInputElement>('[part~="custom-field-modules"] input[type="checkbox"]')];
    async function tick(element: TasukeNewTicket, value: string): Promise<void> {
      const box = boxes(element).find((input) => input.value === value);
      if (box === undefined) throw new Error(`no option ${value}`);
      box.checked = !box.checked;
      box.dispatchEvent(new Event('change'));
      await settle(element);
    }

    it('is a group of checkboxes under its legend, one per option, with its help and error tied to each', async () => {
      stubApi({ 'GET /v1/me/form': respond.json(multiForm) });
      const element = await product();
      const group = root(element).querySelector('fieldset[part~="custom-field-modules"]');
      expect(text(group?.querySelector('legend') ?? null)).toBe('Módulos (opcional)');
      expect([...(group?.querySelectorAll('label') ?? [])].map(text)).toEqual(['Planos', 'Costos', 'Ventas']);
      expect(boxes(element).map((box) => [box.id, box.getAttribute('part'), box.getAttribute('aria-describedby')])).toEqual([
        ['cf-modules', 'custom-field-input', 'cf-modules-hint cf-modules-error'],
        ['cf-modules-1', 'custom-field-input', 'cf-modules-hint cf-modules-error'],
        ['cf-modules-2', 'custom-field-input', 'cf-modules-hint cf-modules-error'],
      ]);
    });

    it('sends the options checked, in the order of the options, and shows the field a contained option raises', async () => {
      const api = stubApi({ 'GET /v1/me/form': respond.json(multiForm), 'POST /v1/tickets': opened });
      const element = await product();
      await tick(element, 'ventas');
      expect(shownKeys(element)).toEqual(['modules']);
      await tick(element, 'planos');
      expect(shownKeys(element)).toEqual(['modules', 'sheet']);
      expect(text(root(element).querySelector('label[for="cf-sheet"]'))).toBe('Lámina (obligatorio)');
      await type(element, 'sheet', 'A-101');
      await write(element, 'No abre');
      await submit(element);
      expect(posted(api)).toEqual([{ body: 'No abre', systemContext, customFields: { modules: ['planos', 'ventas'], sheet: 'A-101' } }]);
    });

    it('sends nothing for it once every option is unchecked, and asks for it when REQUIRED, with focus on its first box', async () => {
      const api = stubApi({ 'GET /v1/me/topics': respond.json(topics), 'GET /v1/me/form': respond.json(multiForm), 'POST /v1/tickets': opened });
      const element = await product();
      await chooseTopic(element, 1, incident);
      await tick(element, 'costos');
      await tick(element, 'costos');
      await write(element, 'No abre');
      await submit(element);
      expect(posted(api)).toEqual([]);
      expect(text(root(element).querySelector('#cf-modules-error'))).toBe('Completa este dato para enviar la consulta.');
      expect(root(element).activeElement?.id).toBe('cf-modules');
    });

    it('starts with the options the host suggests in field-values, only when every one is an option', async () => {
      stubApi({ 'GET /v1/me/form': respond.json(multiForm) });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'field-values': JSON.stringify({ modules: ['costos', 'planos'] }) });
      expect(boxes(element).map((box) => box.checked)).toEqual([true, true, false]);
      element.setFieldValues({ modules: ['costos', 'otros'] });
      await settle(element);
      expect(boxes(element).map((box) => box.checked)).toEqual([false, false, false]);
    });
  });

  describe('a SELECT with more than 10 options', () => {
    const s = { project: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f09' };
    const names = ['Obra Las Condes', 'Edificio Viña del Mar', 'Torre Ñuñoa', 'Condominio Peñalolén', 'Casa Lo Barnechea', 'Bodega Quilicura', 'Oficina Providencia', 'Planta Pudahuel', 'Hospital Talca', 'Colegio Temuco', 'Puente Chacao'];
    const projects = names.map((label, index) => ({ value: `p${String(index + 1)}`, label }));
    const longForm = (rule: 'OPTIONAL' | 'REQUIRED' = 'OPTIONAL'): CustomerForm => ({
      fields: [field(s.project, 'project', 'Proyecto', 'SELECT', { fill: 'SUGGESTED', source: 'HOST', options: projects, defaultRule: rule, help: 'El proyecto de tu consulta.' })],
      topics: [],
      suggestsArticles: false,
    });
    const box = (element: TasukeNewTicket) => root(element).querySelector<HTMLInputElement>('#cf-project') as HTMLInputElement;
    const shownOptions = (element: TasukeNewTicket) => [...root(element).querySelectorAll('#cf-project-listbox [role="option"]')].map(text);
    async function search(element: TasukeNewTicket, query: string): Promise<void> {
      box(element).value = query;
      box(element).dispatchEvent(new Event('input', { bubbles: true }));
      await settle(element);
    }
    async function press(element: TasukeNewTicket, key: string): Promise<KeyboardEvent> {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, composed: true });
      box(element).dispatchEvent(event);
      await settle(element);
      return event;
    }
    async function leave(element: TasukeNewTicket): Promise<void> {
      box(element).dispatchEvent(new FocusEvent('blur'));
      await settle(element);
    }

    it('is a combobox with its listbox, labelled and tied to its help and error like any control', async () => {
      stubApi({ 'GET /v1/me/form': respond.json(longForm()) });
      const element = await product();
      expect(root(element).querySelector('select#cf-project')).toBeNull();
      expect(box(element).getAttribute('role')).toBe('combobox');
      expect(box(element).getAttribute('part')).toBe('custom-field-input');
      expect(box(element).getAttribute('aria-describedby')).toBe('cf-project-hint cf-project-error');
      expect(box(element).getAttribute('aria-invalid')).toBe('false');
      expect(box(element).getAttribute('aria-expanded')).toBe('false');
      expect(box(element).getAttribute('aria-controls')).toBe('cf-project-listbox');
      expect(root(element).querySelector('#cf-project-listbox')?.getAttribute('role')).toBe('listbox');
      expect(text(root(element).querySelector('label[for="cf-project"]'))).toBe('Proyecto (opcional)');
      expect(box(element).placeholder).toBe('Escribe para buscar');
    });

    it('filters by label without case or accents, moves with the arrows and sends the value chosen with Enter', async () => {
      const api = stubApi({ 'GET /v1/me/form': respond.json(longForm()), 'POST /v1/tickets': opened });
      const element = await product();
      await search(element, 'COND');
      expect(box(element).getAttribute('aria-expanded')).toBe('true');
      expect(shownOptions(element)).toEqual(['Obra Las Condes', 'Condominio Peñalolén']);
      await press(element, 'ArrowDown');
      await press(element, 'ArrowDown');
      expect(box(element).getAttribute('aria-activedescendant')).toBe('cf-project-option-1');
      expect(root(element).querySelector('#cf-project-option-1')?.getAttribute('aria-selected')).toBe('true');
      await press(element, 'ArrowUp');
      expect(box(element).getAttribute('aria-activedescendant')).toBe('cf-project-option-0');
      await press(element, 'ArrowDown');
      const enter = await press(element, 'Enter');
      expect(enter.defaultPrevented).toBe(true); // choosing never sends the form
      expect(box(element).value).toBe('Condominio Peñalolén');
      expect(box(element).getAttribute('aria-expanded')).toBe('false');
      await search(element, 'viña');
      expect(shownOptions(element)).toEqual(['Edificio Viña del Mar']);
      await leave(element); // a text that names no option chosen gives back the one chosen
      expect(box(element).value).toBe('Condominio Peñalolén');
      await write(element, 'Hola');
      await submit(element);
      expect(posted(api)).toEqual([{ body: 'Hola', systemContext, customFields: { project: 'p4' } }]);
    });

    it('chooses an option on a click and says when nothing matches', async () => {
      const api = stubApi({ 'GET /v1/me/form': respond.json(longForm()), 'POST /v1/tickets': opened });
      const element = await product();
      await search(element, 'zzz');
      expect(shownOptions(element)).toEqual([]);
      expect(text(root(element).querySelector('[part~="custom-field-no-results"]'))).toBe('No hay opciones que coincidan.');
      await search(element, 'nunoa');
      root(element).querySelector<HTMLElement>('#cf-project-option-0')?.click();
      await settle(element);
      expect(box(element).value).toBe('Torre Ñuñoa');
      await write(element, 'Hola');
      await submit(element);
      expect(posted(api)).toEqual([{ body: 'Hola', systemContext, customFields: { project: 'p3' } }]);
    });

    it('chooses the only match with Enter, without the arrows', async () => {
      stubApi({ 'GET /v1/me/form': respond.json(longForm()) });
      const element = await product();
      await search(element, 'talca');
      await press(element, 'Enter');
      expect(box(element).value).toBe('Hospital Talca');
      expect(box(element).getAttribute('aria-expanded')).toBe('false');
    });

    it('closes with Escape, keeping the dialog open and the option chosen', async () => {
      stubApi({ 'GET /v1/me/form': respond.json(longForm()) });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'field-values': JSON.stringify({ project: 'p11' }) });
      expect(box(element).value).toBe('Puente Chacao'); // the host's suggestion shows by its label
      await search(element, 'obra');
      const escape = await press(element, 'Escape');
      expect(escape.defaultPrevented).toBe(true);
      expect(box(element).value).toBe('Puente Chacao');
      expect(box(element).getAttribute('aria-expanded')).toBe('false');
    });

    it('clears an optional field left blank, and keeps a required one', async () => {
      const api = stubApi({ 'GET /v1/me/form': respond.json(longForm()), 'POST /v1/tickets': opened });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'field-values': JSON.stringify({ project: 'p2' }) });
      await search(element, '');
      await leave(element);
      expect(box(element).value).toBe('');
      await write(element, 'Hola');
      await submit(element);
      expect(posted(api)).toEqual([{ body: 'Hola', systemContext }]);

      stubApi({ 'GET /v1/me/form': respond.json(longForm('REQUIRED')) });
      const required = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'field-values': JSON.stringify({ project: 'p2' }) });
      await search(required, '');
      await leave(required);
      expect(box(required).value).toBe('Edificio Viña del Mar');
    });

    it('asks for it when REQUIRED and nothing is chosen, with focus on it', async () => {
      const api = stubApi({ 'GET /v1/me/form': respond.json(longForm('REQUIRED')), 'POST /v1/tickets': opened });
      const element = await product();
      await write(element, 'Hola');
      await submit(element);
      expect(posted(api)).toEqual([]);
      expect(box(element).getAttribute('aria-invalid')).toBe('true');
      expect(text(root(element).querySelector('#cf-project-error'))).toBe('Completa este dato para enviar la consulta.');
      expect(root(element).activeElement).toBe(box(element));
    });
  });

  it('reads in English with lang="en"', async () => {
    stubApi({ 'GET /v1/me/topics': respond.json(topics), 'GET /v1/me/form': respond.json(form) });
    const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { lang: 'en' });
    await chooseTopic(element, 1, incident);
    expect(text(root(element).querySelector('label[for="cf-projectId"]'))).toBe('Obra (required)');
    expect([...root(element).querySelectorAll('[part~="custom-field-urgent"] label')].map(text)).toEqual(['Yes', 'No']);
  });

  describe('for a product group', () => {
    const aliases = {
      items: [
        { id: ids.a, label: 'Algo no funciona', topics: [{ id: incident, name: 'Incidencia técnica', parentTopicId: null, depth: 1 }, { id: login, name: 'Login', parentTopicId: incident, depth: 2 }] },
        { id: ids.b, label: 'Facturas', topics: [{ id: billing, name: 'Facturación', parentTopicId: null, depth: 1 }] },
      ],
    };
    const billingForm: CustomerForm = { fields: [field(f.seats, 'invoice', 'Factura', 'TEXT')], topics: [{ topicId: billing, parentTopicId: null, fieldRules: [] }], suggestsArticles: false };
    async function chooseAlias(element: TasukeNewTicket, aliasId: string): Promise<void> {
      const select = root(element).querySelector<HTMLSelectElement>('#alias') as HTMLSelectElement;
      select.value = aliasId;
      select.dispatchEvent(new Event('change'));
      await settle(element);
    }

    it("reads the form of the chosen alias's product, resolved for the alias's topic, and starts again for another alias", async () => {
      const api = stubApi({
        'GET /v1/me/aliases': respond.json(aliases),
        [`GET /v1/me/form?aliasId=${ids.a}`]: respond.json(form),
        [`GET /v1/me/form?aliasId=${ids.b}`]: respond.json(billingForm),
        'POST /v1/tickets': opened,
      });
      const element = await mount<TasukeNewTicket>('tasuke-new-ticket', { 'group-key': 'group-1' });
      expect(api.calls.map((call) => call.path)).toEqual(['/v1/me/aliases']); // no form before an alias
      expect(root(element).querySelector('[part~="custom-fields"]')).toBeNull();
      await chooseAlias(element, ids.a);
      expect(text(root(element).querySelector('label[for="cf-projectId"]'))).toBe('Obra (obligatorio)'); // the alias's level-1 topic requires it
      await type(element, 'projectId', 'Obra Las Condes');
      await chooseAlias(element, ids.b);
      expect(shownKeys(element)).toEqual(['invoice']);
      await chooseAlias(element, ids.a);
      expect(control(element, 'projectId')?.value).toBe(''); // what was written for another alias is not carried over
      await type(element, 'projectId', 'Obra Vitacura');
      await write(element, 'Hola');
      await submit(element);
      expect(posted(api)).toEqual([{ body: 'Hola', aliasId: ids.a, systemContext, customFields: { projectId: 'Obra Vitacura' } }]);
      expect(api.calls.filter((call) => call.path.startsWith('/v1/me/form')).map((call) => call.path)).toEqual([`/v1/me/form?aliasId=${ids.a}`, `/v1/me/form?aliasId=${ids.b}`]);
    });
  });
});
