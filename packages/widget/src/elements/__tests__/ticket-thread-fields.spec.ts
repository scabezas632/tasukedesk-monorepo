import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CustomerEditableCustomField, TicketCustomFieldValue } from '@tasuke/sdk';
import '../ticket-thread.js';
import type { TasukeTicketThread } from '../ticket-thread.js';
import { ids, mount, respond, settle, shadow, stubApi, text, ticketView } from './support.js';

afterEach(() => {
  document.body.replaceChildren();
  vi.unstubAllGlobals();
});

const f = { project: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f01', platform: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f02', urgent: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f03', seats: '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f04' };
const editable: CustomerEditableCustomField[] = [
  { fieldId: f.project, key: 'projectId', label: 'Obra', help: 'La obra afectada.', type: 'TEXT', options: [], required: true },
  { fieldId: f.platform, key: 'platform', label: 'Plataforma', help: null, type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }], required: false },
  { fieldId: f.urgent, key: 'urgent', label: 'Urgente', help: null, type: 'CHECKBOX', options: [], required: false },
  { fieldId: f.seats, key: 'seats', label: 'Puestos', help: null, type: 'NUMBER', options: [], required: false },
];
const values: TicketCustomFieldValue[] = [
  { fieldId: f.project, key: 'projectId', fill: 'MANUAL', value: 'Las Condes' },
  { fieldId: f.platform, key: 'platform', fill: 'MANUAL', value: 'app', label: 'App móvil' },
  { fieldId: f.urgent, key: 'urgent', fill: 'MANUAL', value: false },
];
const view = (overrides: Parameters<typeof ticketView>[0] = {}) => ticketView({ statusCategory: 'OPEN', customFields: values, editableCustomFields: editable, ...overrides });
const route = `GET /v1/tickets/${ids.a}`;
const put = `PUT /v1/me/tickets/${ids.a}/custom-fields`;

const section = (element: TasukeTicketThread) => shadow(element).querySelector('[part~="ticket-fields"]');
const button = (element: TasukeTicketThread, part: string) => shadow(element).querySelector<HTMLButtonElement>(`[part~="${part}"]`);
const control = (element: TasukeTicketThread, key: string) => shadow(element).querySelector<HTMLInputElement & HTMLSelectElement>(`#tf-${key}`);
async function click(element: TasukeTicketThread, part: string): Promise<void> {
  button(element, part)?.click();
  await settle(element);
}
async function type(element: TasukeTicketThread, key: string, value: string): Promise<void> {
  const input = control(element, key);
  if (input === null) throw new Error(`no control for ${key}`);
  input.value = value;
  input.dispatchEvent(new Event(input.tagName === 'SELECT' ? 'change' : 'input'));
  await settle(element);
}
const thread = () => mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a });

describe('<tasuke-ticket-thread> custom fields (ADR-0118 §10)', () => {
  it('lists the fields the customer may edit under «Datos de tu consulta», with their values or «Sin completar»', async () => {
    stubApi({ [route]: respond.json(view()) });
    const element = await thread();
    const fields = section(element);
    expect(text(fields?.querySelector('h3'))).toBe('Datos de tu consulta');
    expect(fields?.getAttribute('aria-labelledby')).toBe(fields?.querySelector('h3')?.id);
    expect([...(fields?.querySelectorAll('dt') ?? [])].map(text)).toEqual(['Obra', 'Plataforma', 'Urgente', 'Puestos']);
    expect([...(fields?.querySelectorAll('dd') ?? [])].map(text)).toEqual(['Las Condes', 'App móvil', 'No', 'Sin completar']);
    expect(text(button(element, 'ticket-fields-edit'))).toBe('Editar datos');
  });

  it('shows nothing when the request has no field the customer may see', async () => {
    stubApi({ [route]: respond.json(ticketView()) });
    expect(section(await thread())).toBeNull();
  });

  it('edits the fields with the controls of a new request and sends only what changed, a value emptied as null', async () => {
    const api = stubApi({
      [route]: respond.json(view()),
      [put]: respond.json({ customFields: [{ fieldId: f.project, key: 'projectId', fill: 'MANUAL', value: 'Vitacura' }, { fieldId: f.urgent, key: 'urgent', fill: 'MANUAL', value: true }, { fieldId: f.seats, key: 'seats', fill: 'MANUAL', value: 4 }] }),
    });
    const element = await thread();
    await click(element, 'ticket-fields-edit');
    expect(control(element, 'projectId')?.value).toBe('Las Condes');
    expect(text(shadow(element).querySelector('label[for="tf-projectId"]'))).toBe('Obra (obligatorio)');
    expect(control(element, 'projectId')?.getAttribute('aria-describedby')).toBe('tf-projectId-hint tf-projectId-error');
    expect(control(element, 'platform')?.value).toBe('app');
    await type(element, 'projectId', 'Vitacura');
    await type(element, 'platform', '');
    const yes = control(element, 'urgent') as HTMLInputElement;
    yes.checked = true;
    yes.dispatchEvent(new Event('change'));
    await type(element, 'seats', '4');
    await click(element, 'ticket-fields-save');
    expect(api.calls.filter((call) => call.method === 'PUT')).toEqual([{ method: 'PUT', path: `/v1/me/tickets/${ids.a}/custom-fields`, body: { values: { projectId: 'Vitacura', platform: null, urgent: true, seats: 4 } } }]);
    expect([...(section(element)?.querySelectorAll('dd') ?? [])].map(text)).toEqual(['Vitacura', 'Sin completar', 'Sí', '4']);
    expect(text(section(element)?.querySelector('[role="status"]'))).toBe('Guardamos los datos de tu consulta.');
  });

  it('asks for a required field before saving, beside it and with focus on it, and saves nothing', async () => {
    const api = stubApi({ [route]: respond.json(view()) });
    const element = await thread();
    await click(element, 'ticket-fields-edit');
    await type(element, 'projectId', '  ');
    await click(element, 'ticket-fields-save');
    expect(api.calls.filter((call) => call.method === 'PUT')).toEqual([]);
    expect(control(element, 'projectId')?.getAttribute('aria-invalid')).toBe('true');
    expect(text(shadow(element).querySelector('#tf-projectId-error'))).toBe('Completa este dato para enviar la consulta.');
    expect(shadow(element).activeElement).toBe(control(element, 'projectId'));
  });

  it('puts the refusals of the API beside their fields, and keeps what was written', async () => {
    stubApi({ [route]: respond.json(view()), [put]: respond.problem(422, 'CUSTOM_FIELD_INVALID', { customFieldErrors: [{ key: 'seats', reason: 'TYPE' }] }) });
    const element = await thread();
    await click(element, 'ticket-fields-edit');
    await type(element, 'seats', '7');
    await click(element, 'ticket-fields-save');
    expect(text(shadow(element).querySelector('#tf-seats-error'))).toBe('Escribe un número.');
    expect(control(element, 'seats')?.value).toBe('7');
  });

  it('offers no editor while the request is solved or closed', async () => {
    for (const statusCategory of ['SOLVED', 'CLOSED'] as const) {
      stubApi({ [route]: respond.json(view({ statusCategory })) });
      const element = await thread();
      expect([...(section(element)?.querySelectorAll('dd') ?? [])].map(text)).toEqual(['Las Condes', 'App móvil', 'No', 'Sin completar']);
      expect(button(element, 'ticket-fields-edit')).toBeNull();
      document.body.replaceChildren();
    }
  });

  it('closes the editor for good when the API says the request takes no more changes', async () => {
    stubApi({ [route]: respond.json(view()), [put]: respond.problem(409, 'CUSTOM_FIELDS_NOT_EDITABLE') });
    const element = await thread();
    await click(element, 'ticket-fields-edit');
    await type(element, 'projectId', 'Vitacura');
    await click(element, 'ticket-fields-save');
    expect(control(element, 'projectId')).toBeNull();
    expect(button(element, 'ticket-fields-edit')).toBeNull();
    expect(text(section(element)?.querySelector('[role="alert"]'))).toBe('Esta consulta ya no admite cambios en sus datos.');
    expect([...(section(element)?.querySelectorAll('dd') ?? [])].map(text)[0]).toBe('Las Condes'); // nothing changed
  });

  it('leaves the editor with «Cancelar», changing nothing', async () => {
    const api = stubApi({ [route]: respond.json(view()) });
    const element = await thread();
    await click(element, 'ticket-fields-edit');
    await type(element, 'projectId', 'Vitacura');
    await click(element, 'ticket-fields-cancel');
    expect(api.calls.filter((call) => call.method === 'PUT')).toEqual([]);
    expect([...(section(element)?.querySelectorAll('dd') ?? [])].map(text)[0]).toBe('Las Condes');
  });

  it('shows a MULTI_SELECT by the labels kept, and edits it as a group of checkboxes, sending the new list, and null once every box is unchecked (Q8)', async () => {
    const modules = '0198f0c1-7b2e-7c3a-9d41-5a6e2f8b1f05';
    const field: CustomerEditableCustomField = { fieldId: modules, key: 'modules', label: 'Módulos', help: null, type: 'MULTI_SELECT', options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }, { value: 'ventas', label: 'Ventas' }], required: false };
    const stored: TicketCustomFieldValue = { fieldId: modules, key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['ventas', 'planos'], label: ['Ventas', 'Planos'] };
    const api = stubApi({
      [route]: respond.json(ticketView({ statusCategory: 'OPEN', customFields: [stored], editableCustomFields: [field] })),
      [put]: respond.json({ customFields: [{ ...stored, value: ['planos', 'costos'], label: ['Planos', 'Costos'] }] }),
    });
    const element = await thread();
    expect([...(section(element)?.querySelectorAll('dd') ?? [])].map(text)).toEqual(['Ventas, Planos']);
    await click(element, 'ticket-fields-edit');
    const boxes = () => [...shadow(element).querySelectorAll<HTMLInputElement>('fieldset[part~="custom-field-modules"] input[type="checkbox"]')];
    expect(text(shadow(element).querySelector('fieldset[part~="custom-field-modules"] legend'))).toBe('Módulos (opcional)');
    expect(boxes().map((box) => box.checked)).toEqual([true, false, true]);
    const toggle = async (index: number) => {
      const box = boxes()[index] as HTMLInputElement;
      box.checked = !box.checked;
      box.dispatchEvent(new Event('change'));
      await settle(element);
    };
    await toggle(2);
    await toggle(1);
    await click(element, 'ticket-fields-save');
    expect(api.calls.filter((call) => call.method === 'PUT').map((call) => call.body)).toEqual([{ values: { modules: ['planos', 'costos'] } }]);
    expect([...(section(element)?.querySelectorAll('dd') ?? [])].map(text)).toEqual(['Planos, Costos']);
    await click(element, 'ticket-fields-edit');
    await toggle(0);
    await toggle(1);
    await click(element, 'ticket-fields-save');
    expect(api.calls.filter((call) => call.method === 'PUT').map((call) => call.body).at(-1)).toEqual({ values: { modules: null } });
  });

  it('shows the fields in the chat variant too', async () => {
    stubApi({ [route]: respond.json(view()) });
    const element = await mount<TasukeTicketThread>('tasuke-ticket-thread', { 'ticket-id': ids.a, variant: 'chat' });
    expect(section(element)).not.toBeNull();
  });
});
