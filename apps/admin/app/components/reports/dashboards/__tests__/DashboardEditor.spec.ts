// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportDashboard } from '@tasuke/sdk';
import { reportCard, reportResult } from '../../../../test-support/reports';
import { EMPTY_DIRECTORY } from '../../../../utils/directory';
import DashboardEditor from '../DashboardEditor.vue';

/** The editor of a report dashboard (ADR-0192 §1, §4): what it sends, what it refuses to send, the preview of a card and what happens when somebody else saved first. */
const LIST = '/api/products/p1/report-dashboards';
const other = reportCard({ id: '3d1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a05', title: 'Por empresa', groupings: [{ by: 'COMPANY' }] });
const stored: ReportDashboard = { id: 'd1', productId: 'p1', name: 'Soporte', periodDays: 7, minimumRole: 'AGENT', version: 3, createdAt: '', updatedAt: '', cards: [reportCard(), other] };
const problem = (code: string) => Object.assign(new Error('refused'), { data: { data: { code } } });
type Options = { method?: string; body?: Record<string, unknown> };
let answer: (url: string, options: Options) => unknown;
const api = vi.fn((url: string, options: Options = {}) => {
  const given = answer(url, options);
  return given instanceof Error ? Promise.reject(given) : Promise.resolve(given);
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] });
  vi.setSystemTime(new Date(2026, 11, 31, 15, 30));
  api.mockClear();
  answer = (url) => (url.endsWith('/preview') ? reportResult() : { id: 'd9', version: 1 });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = '';
});

const agents = [{ id: 'a1', displayName: 'Ana Pérez', active: true }] as never;
const show = (props: { stored?: ReportDashboard; administers?: boolean } = {}) =>
  mount(DashboardEditor, { attachTo: document.body, props: { productId: 'p1', administers: false, sources: { directory: { ...EMPTY_DIRECTORY, agents }, fields: [], products: [] }, ...props } });
const field = (wrapper: VueWrapper, label: string) => {
  const found = wrapper.findAll('label').find((one) => one.text() === label);
  if (found === undefined) throw new Error(`no field «${label}»`);
  return wrapper.get(`[id="${found.attributes('for')}"]`);
};
const part = (wrapper: VueWrapper, name: string) => wrapper.findAll(`[data-part="${name}"]`);
const sent = (method: string) => api.mock.calls.filter(([, options]) => options?.method === method).filter(([url]) => !url.endsWith('/preview'));
const save = async (wrapper: VueWrapper) => {
  await wrapper.get('[data-part="save"]').trigger('click');
  await flushPromises();
};

describe('a new dashboard', () => {
  it('is created with its cards, and says which one it is now', async () => {
    const wrapper = show();
    await field(wrapper, 'Nombre').setValue(' Mesa de ayuda ');
    await wrapper.get('[data-part="add-card"]').trigger('click');
    await field(wrapper, 'Título').setValue('Por semana');
    await field(wrapper, 'Y separar por').setValue('PRIORITY');
    await save(wrapper);
    expect(sent('POST')).toEqual([[LIST, { method: 'POST', body: {
      name: 'Mesa de ayuda', periodDays: 30, minimumRole: 'SUPERVISOR',
      cards: [{ title: 'Por semana', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TIME', step: 'WEEK' }, { by: 'PRIORITY' }], filters: [], shape: 'BARS', width: 'HALF' }],
    } }]]);
    expect(wrapper.emitted('saved')).toEqual([['d9']]);
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([false]);
  });

  it('is not sent while something is missing: it marks it and opens the card that has it', async () => {
    const wrapper = show();
    await wrapper.get('[data-part="add-card"]').trigger('click');
    await wrapper.get('[data-part="card-toggle"]').trigger('click');
    expect(wrapper.find('[data-part="card-form"]').exists()).toBe(false);
    await field(wrapper, 'Días que muestra al abrirlo').setValue('400');
    await save(wrapper);
    expect(sent('POST')).toEqual([]);
    expect(wrapper.text()).toContain('Escribe un nombre.');
    expect(wrapper.text()).toContain('Escribe un número entero de 1 a 366.');
    expect(wrapper.get('[data-part="card-form"]').text()).toContain('Escribe un título para la tarjeta.');
  });

  it('is offered only to roles up to the one of who writes it', () => {
    const roles = (wrapper: VueWrapper) => field(wrapper, 'Quién lo ve').findAll('option').map((option) => option.attributes('value'));
    expect(roles(show())).toEqual(['VIEWER', 'AGENT', 'SUPERVISOR']);
    expect(roles(show({ administers: true }))).toEqual(['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
  });

  it('says in words why it was refused, and keeps what was typed', async () => {
    answer = () => problem('REPORT_DASHBOARD_LIMIT_REACHED');
    const wrapper = show();
    await field(wrapper, 'Nombre').setValue('Otro');
    await save(wrapper);
    expect(wrapper.get('[data-part="error"]').text()).toContain('El producto ya tiene el máximo de tableros.');
    expect((field(wrapper, 'Nombre').element as HTMLInputElement).value).toBe('Otro');
    expect(wrapper.emitted('saved')).toBeUndefined();
  });
});

describe('a dashboard that exists', () => {
  it('is replaced whole at the version that was read', async () => {
    const wrapper = show({ stored });
    expect(wrapper.emitted('dirty') ?? []).not.toContainEqual([true]);
    await wrapper.findAll('[data-part="card-down"]')[0]?.trigger('click');
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([true]);
    expect(part(wrapper, 'card-name').map((name) => name.text())).toEqual(['Por empresa', 'Creados por tema']);
    expect(wrapper.get('[role="status"]').text()).toBe('Creados por tema: lugar 2 de 2.');
    await wrapper.findAll('[data-part="card-drop"]')[1]?.trigger('click');
    await save(wrapper);
    expect(sent('PUT')).toEqual([[`${LIST}/d1`, { method: 'PUT', body: { name: 'Soporte', periodDays: 7, minimumRole: 'AGENT', cards: [other], expectedVersion: 3 } }]]);
    expect(wrapper.emitted('saved')).toEqual([['d1']]);
  });

  it('keeps what was typed when somebody else saved first, and lets one version win on purpose', async () => {
    const theirs = { ...stored, name: 'Soporte de ellos', version: 4 };
    answer = (_url, { method }) => (method === 'PUT' ? problem('CONCURRENT_MODIFICATION') : theirs);
    const wrapper = show({ stored });
    await field(wrapper, 'Nombre').setValue('Soporte mío');
    await save(wrapper);
    expect(wrapper.get('[data-part="conflict"]').text()).toContain('Otra persona cambió este tablero mientras lo editabas');
    expect((field(wrapper, 'Nombre').element as HTMLInputElement).value).toBe('Soporte mío');
    answer = () => ({ id: 'd1', version: 5 });
    await save(wrapper);
    expect(sent('PUT').at(-1)?.[1]?.body).toMatchObject({ name: 'Soporte mío', expectedVersion: 4 });
  });

  it('takes the version of the other person when asked', async () => {
    answer = (_url, { method }) => (method === 'PUT' ? problem('CONCURRENT_MODIFICATION') : { ...stored, name: 'Soporte de ellos', version: 4 });
    const wrapper = show({ stored });
    await field(wrapper, 'Nombre').setValue('Soporte mío');
    await save(wrapper);
    await wrapper.get('[data-part="conflict-load"]').trigger('click');
    expect((field(wrapper, 'Nombre').element as HTMLInputElement).value).toBe('Soporte de ellos');
    expect(wrapper.find('[data-part="conflict"]').exists()).toBe(false);
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([false]);
  });

  it('stops at twelve cards', () => {
    const cards = Array.from({ length: 12 }, (_, at) => reportCard({ id: `c${at}` }));
    expect(show({ stored: { ...stored, cards } }).get('[data-part="add-card"]').attributes('disabled')).toBeDefined();
  });
});

describe('the preview of a card', () => {
  const previews = () => api.mock.calls.filter(([url]) => url.endsWith('/preview')).map(([, options]) => options?.body);
  const open = async (wrapper: VueWrapper) => {
    await wrapper.get('[data-part="card-toggle"]').trigger('click');
    await flushPromises();
  };
  const settle = async () => {
    vi.advanceTimersByTime(500);
    await flushPromises();
  };

  it('asks for the card as it is now, for the days of the dashboard, and once after several changes', async () => {
    const wrapper = show({ stored });
    await open(wrapper);
    expect(previews()).toEqual([{ from: '2026-12-25', to: '2026-12-31', card: { title: 'Creados por tema', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TOPIC' }], filters: [], shape: 'BARS', width: 'HALF' } }]);
    await field(wrapper, 'Qué mide').setValue('RESOLUTION_TIME');
    await field(wrapper, 'Agrupar por').setValue('STATUS');
    await settle();
    expect(previews()).toHaveLength(2);
    expect(previews().at(-1)).toMatchObject({ card: { measure: 'RESOLUTION_TIME', hours: 'BUSINESS', groupings: [{ by: 'STATUS' }] } });
  });

  it('asks nothing for a new title or width, nor with a filter that has no value yet', async () => {
    const wrapper = show({ stored });
    await open(wrapper);
    await field(wrapper, 'Título').setValue('Otro título');
    await field(wrapper, 'Ancho').setValue('FULL');
    await field(wrapper, 'Añadir un filtro').setValue('ASSIGNEE');
    await settle();
    expect(previews()).toHaveLength(1);
    expect(wrapper.text()).toContain('los demás no verán esta tarjeta');
    await field(wrapper, 'Ana Pérez').setValue(true);
    await settle();
    expect(previews().at(-1)).toMatchObject({ card: { filters: [{ by: 'ASSIGNEE', values: ['a1'] }] } });
  });

  it('opens no tickets: the card is not saved yet', async () => {
    const wrapper = show({ stored: { ...stored, cards: [reportCard({ groupings: [], shape: 'FIGURE' })] } });
    answer = () => reportResult({ total: { count: 8 } });
    await open(wrapper);
    expect(wrapper.get('[data-part="card-preview"]').text()).toContain('8');
    expect(wrapper.find('[data-part="report-mark"]').exists()).toBe(false);
  });
});
