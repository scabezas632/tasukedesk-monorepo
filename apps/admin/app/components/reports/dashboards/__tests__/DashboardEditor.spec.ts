// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { VueWrapper } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReportDashboard } from '@tasuke/sdk';
import { reportCard, reportResult } from '../../../../test-support/reports';
import { EMPTY_DIRECTORY } from '../../../../utils/directory';
import type { ReportableProduct, StoredDashboard } from '../../../../utils/report-draft';
import DashboardEditor from '../DashboardEditor.vue';

/** The editor of a report dashboard (ADR-0192 §1, §4): its cards are arranged on the dashboard itself, what it sends, what it refuses to send and what happens when somebody else saved first. */
const LIST = '/api/products/p1/report-dashboards';
const first = reportCard({ place: { x: 0, y: 0, w: 12, h: 8 } });
const other = reportCard({ id: '3d1f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a05', title: 'Por empresa', groupings: [{ by: 'COMPANY' }], place: { x: 12, y: 0, w: 12, h: 8 } });
const stored: ReportDashboard = { id: 'd1', productId: 'p1', name: 'Soporte', periodDays: 7, minimumRole: 'AGENT', version: 3, createdAt: '', updatedAt: '', cards: [first, other] };
const problem = (code: string) => Object.assign(new Error('refused'), { data: { data: { code } } });
type Options = { method?: string; body?: Record<string, unknown> };
type Place = { x: number; y: number; w: number; h: number };
let answer: (url: string, options: Options) => unknown;
const api = vi.fn((url: string, options: Options = {}) => {
  const given = answer(url, options);
  return given instanceof Error ? Promise.reject(given) : Promise.resolve(given);
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'] });
  vi.setSystemTime(new Date(2026, 11, 31, 15, 30));
  api.mockClear();
  answer = (url) => (url.endsWith('/preview') ? reportResult() : { id: 'd9', version: 1 });
  Object.assign(globalThis, { useApi: () => api });
  // A grid of 24 columns of 50 px, the last one without its gap, in the middle of a tall window: nothing scrolls by itself.
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1188);
  vi.stubGlobal('innerHeight', 2000);
});
afterEach(() => {
  shown?.unmount();
  shown = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  document.body.innerHTML = '';
});

let shown: VueWrapper | undefined;
const agents = [{ id: 'a1', displayName: 'Ana Pérez', active: true }] as never;
const show = async (props: { url?: string; stored?: StoredDashboard; administers?: boolean; products?: readonly ReportableProduct[] } = {}) => {
  const wrapper = mount(DashboardEditor, { attachTo: document.body, props: { url: LIST, administers: false, sources: { directory: { ...EMPTY_DIRECTORY, agents }, fields: [], aliases: [], products: [] }, ...props } });
  shown = wrapper;
  await flushPromises();
  return wrapper;
};
const field = (wrapper: VueWrapper, label: string) => {
  const found = wrapper.findAll('label').find((one) => one.text() === label);
  if (found === undefined) throw new Error(`no field «${label}»`);
  return wrapper.get(`[id="${found.attributes('for')}"]`);
};
const press = async (wrapper: VueWrapper, selector: string) => {
  await wrapper.get(selector).trigger('click');
  await flushPromises();
};
const part = (name: string) => `[data-part="${name}"]`;
/** The button that ends the dialog that is open. */
const apply = async (wrapper: VueWrapper) => {
  await wrapper.get('dialog[open] form').trigger('submit');
  await flushPromises();
};
const cards = (wrapper: VueWrapper) => wrapper.findAll(part('canvas-card'));
const named = (wrapper: VueWrapper, title: string) => {
  const found = cards(wrapper).find((card) => card.attributes('aria-label') === title);
  if (found === undefined) throw new Error(`no card «${title}»`);
  return found;
};
const places = (wrapper: VueWrapper) =>
  Object.fromEntries(cards(wrapper).map((card): [string, number[]] => [card.attributes('aria-label') ?? '', ['--x', '--y', '--w', '--h'].map((name) => Number((card.element as HTMLElement).style.getPropertyValue(name)))]));
const choose = async (wrapper: VueWrapper, title: string, item: string) => {
  await named(wrapper, title).get(part('card-menu')).trigger('click');
  await flushPromises();
  await wrapper.get(part(item)).trigger('click');
  await flushPromises();
};
const sent = (method: string) => api.mock.calls.filter(([, options]) => options?.method === method).filter(([url]) => !url.endsWith('/preview'));
const sentCards = () => (sent('PUT').at(-1)?.[1]?.body?.cards ?? []) as { title: string; place: Place }[];
const previews = () => api.mock.calls.filter(([url]) => url.endsWith('/preview')).map(([, options]) => options?.body);
const save = (wrapper: VueWrapper) => press(wrapper, part('save'));
const news = (wrapper: VueWrapper) => wrapper.get(part('editor-news')).text();

describe('a new dashboard', () => {
  it('starts with its name, takes cards from the gallery one under the other, and is created whole', async () => {
    const wrapper = await show();
    expect(document.activeElement).toBe(field(wrapper, 'Nombre').element);
    await field(wrapper, 'Nombre').setValue(' Mesa de ayuda ');
    await apply(wrapper);
    expect(wrapper.get(part('editor-about')).text()).toContain('Mesa de ayuda');
    await press(wrapper, part('add-card'));
    await press(wrapper, '[data-kind="byTopic"]');
    await press(wrapper, part('add-card'));
    await press(wrapper, '[data-kind="resolution"]');
    expect(news(wrapper)).toBe('Tiempo de resolución se añadió al final.');
    await save(wrapper);
    expect(sent('POST')).toEqual([[LIST, { method: 'POST', body: {
      name: 'Mesa de ayuda', periodDays: 30, minimumRole: 'SUPERVISOR',
      cards: [
        { title: 'Tickets creados por tema', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TOPIC' }], filters: [], shape: 'BARS', place: { x: 0, y: 0, w: 12, h: 9 } },
        { title: 'Tiempo de resolución', measure: 'RESOLUTION_TIME', hours: 'ELAPSED', groupings: [], filters: [], shape: 'FIGURE', place: { x: 0, y: 9, w: 6, h: 6 } },
      ],
    } }]]);
    expect(wrapper.emitted('saved')).toEqual([['d9']]);
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([false]);
  });

  it('asks for what is missing when it is saved, and goes on once it has it', async () => {
    const wrapper = await show();
    await press(wrapper, `dialog[open] ${part('cancel')}`);
    await save(wrapper);
    expect(sent('POST')).toEqual([]);
    expect(wrapper.get('dialog[open]').text()).toContain('Escribe un nombre.');
    await field(wrapper, 'Nombre').setValue('Otro');
    await field(wrapper, 'Días que muestra al abrirlo').setValue('400');
    await apply(wrapper);
    expect(wrapper.get('dialog[open]').text()).toContain('Escribe un número entero de 1 a 366.');
    await field(wrapper, 'Días que muestra al abrirlo').setValue('90');
    await apply(wrapper);
    expect(sent('POST')[0]?.[1]?.body).toEqual({ name: 'Otro', periodDays: 90, minimumRole: 'SUPERVISOR', cards: [] });
  });

  it('is offered only to roles up to the one of who writes it', async () => {
    const roles = (wrapper: VueWrapper) => field(wrapper, 'Quién lo ve').findAll('option').map((option) => option.attributes('value'));
    expect(roles(await show())).toEqual(['VIEWER', 'AGENT', 'SUPERVISOR']);
    shown?.unmount();
    expect(roles(await show({ administers: true }))).toEqual(['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN']);
  });

  it('says in words why it was refused, and keeps what was typed', async () => {
    answer = () => problem('REPORT_DASHBOARD_LIMIT_REACHED');
    const wrapper = await show();
    await field(wrapper, 'Nombre').setValue('Otro');
    await apply(wrapper);
    await save(wrapper);
    expect(wrapper.get(part('error')).text()).toContain('Ya hay el máximo de tableros.');
    expect(wrapper.get(part('editor-about')).text()).toContain('Otro');
    expect(wrapper.emitted('saved')).toBeUndefined();
  });

  it('takes a card written from nothing, once it has a title', async () => {
    const wrapper = await show();
    await press(wrapper, `dialog[open] ${part('cancel')}`);
    await press(wrapper, part('add-card'));
    await press(wrapper, part('gallery-own'));
    await field(wrapper, 'Y separar por').setValue('PRIORITY');
    await apply(wrapper);
    expect(wrapper.get(part('card-form')).text()).toContain('Escribe un título para la tarjeta.');
    expect(cards(wrapper)).toHaveLength(0);
    await field(wrapper, 'Título').setValue('Por semana');
    await apply(wrapper);
    expect(places(wrapper)).toEqual({ 'Por semana': [0, 0, 12, 9] });
  });
});

describe('the cards of a dashboard, by the keyboard and by their menu', () => {
  it('move with the arrows and change their size with Shift, and every step can be undone', async () => {
    const wrapper = await show({ stored });
    expect(wrapper.emitted('dirty') ?? []).not.toContainEqual([true]);
    await named(wrapper, 'Creados por tema').trigger('keydown', { key: 'ArrowDown' });
    expect(places(wrapper)).toEqual({ 'Creados por tema': [0, 1, 12, 8], 'Por empresa': [12, 0, 12, 8] });
    expect(news(wrapper)).toBe('Creados por tema: columna 1, fila 2.');
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([true]);
    await named(wrapper, 'Creados por tema').trigger('keydown', { key: 'ArrowRight', shiftKey: true });
    expect(places(wrapper)).toEqual({ 'Creados por tema': [0, 1, 13, 8], 'Por empresa': [12, 9, 12, 8] });
    expect(news(wrapper)).toBe('Creados por tema: 13 de 24 columnas y 8 filas.');
    await press(wrapper, part('undo'));
    await press(wrapper, part('undo'));
    expect(places(wrapper)).toEqual({ 'Creados por tema': [0, 0, 12, 8], 'Por empresa': [12, 0, 12, 8] });
    expect(wrapper.get(part('undo')).attributes('disabled')).toBeDefined();
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([false]);
  });

  it('keep the focus while they change place, and are read from the top', async () => {
    const wrapper = await show({ stored });
    (named(wrapper, 'Creados por tema').element as HTMLElement).focus();
    await named(wrapper, 'Creados por tema').trigger('keydown', { key: 'ArrowDown' });
    await flushPromises();
    expect(cards(wrapper).map((card) => card.attributes('aria-label'))).toEqual(['Por empresa', 'Creados por tema']);
    expect(document.activeElement?.getAttribute('aria-label')).toBe('Creados por tema');
  });

  it('move and change their size with the buttons of the menu, which stays open', async () => {
    const wrapper = await show({ stored });
    await choose(wrapper, 'Por empresa', 'card-arrange');
    await press(wrapper, part('pad-down'));
    await press(wrapper, part('pad-down'));
    await press(wrapper, part('pad-narrower'));
    await press(wrapper, part('pad-taller'));
    expect(places(wrapper)).toEqual({ 'Creados por tema': [0, 0, 12, 8], 'Por empresa': [12, 2, 11, 9] });
  });

  it('are taken out from the menu, and come back with Undo', async () => {
    const wrapper = await show({ stored });
    await choose(wrapper, 'Por empresa', 'card-drop');
    expect(Object.keys(places(wrapper))).toEqual(['Creados por tema']);
    expect(news(wrapper)).toBe('Por empresa se quitó. Puedes deshacerlo.');
    expect(document.activeElement).toBe(wrapper.get(part('undo')).element);
    await press(wrapper, part('undo'));
    expect(Object.keys(places(wrapper))).toEqual(['Creados por tema', 'Por empresa']);
  });

  it('are written in their form, and change only when it is applied', async () => {
    const wrapper = await show({ stored });
    await choose(wrapper, 'Por empresa', 'card-edit');
    await field(wrapper, 'Título').setValue('Otro');
    await press(wrapper, `dialog[open] ${part('cancel')}`);
    expect(Object.keys(places(wrapper))).toEqual(['Creados por tema', 'Por empresa']);
    await choose(wrapper, 'Por empresa', 'card-edit');
    await field(wrapper, 'Título').setValue('Por cliente');
    await apply(wrapper);
    expect(Object.keys(places(wrapper))).toEqual(['Creados por tema', 'Por cliente']);
  });

  it('grow when what they draw now needs more room', async () => {
    const wrapper = await show({ stored: { ...stored, cards: [reportCard({ title: 'Cifra', groupings: [], shape: 'FIGURE', place: { x: 20, y: 0, w: 4, h: 4 } })] } });
    await choose(wrapper, 'Cifra', 'card-edit');
    await field(wrapper, 'Agrupar por').setValue('TOPIC');
    await apply(wrapper);
    expect(places(wrapper)).toEqual({ Cifra: [18, 0, 6, 6] });
  });
});

describe('the cards of a dashboard, by a pointer', () => {
  const pointer = (type: string, x: number, y: number, more: PointerEventInit = {}) => new PointerEvent(type, { bubbles: true, cancelable: true, button: 0, isPrimary: true, pointerId: 1, pointerType: 'mouse', clientX: x, clientY: y, ...more });
  const on = async (target: EventTarget, event: PointerEvent) => {
    target.dispatchEvent(event);
    await flushPromises();
  };
  const settle = async () => {
    vi.advanceTimersByTime(100);
    await flushPromises();
  };

  it('are dragged from anywhere on them, and land on the grid where they are let go', async () => {
    const wrapper = await show({ stored });
    const asked = previews().length;
    await on(named(wrapper, 'Creados por tema').get('h2').element, pointer('pointerdown', 400, 400));
    await on(window, pointer('pointermove', 470, 760));
    expect((named(wrapper, 'Creados por tema').element as HTMLElement).style.insetBlockStart).toBe('360px');
    expect((wrapper.get(part('landing')).element as HTMLElement).style.getPropertyValue('--y')).toBe('10');
    await on(window, pointer('pointerup', 470, 760));
    expect(places(wrapper)).toEqual({ 'Por empresa': [12, 0, 12, 8], 'Creados por tema': [1, 10, 12, 8] });
    expect(wrapper.find(part('landing')).exists()).toBe(false);
    expect(previews()).toHaveLength(asked);
    await save(wrapper);
    expect(sentCards().map(({ title, place }) => [title, place])).toEqual([['Creados por tema', { x: 1, y: 10, w: 12, h: 8 }], ['Por empresa', other.place]]);
  });

  it('change places with the card they are let go on, which makes room before', async () => {
    const wrapper = await show({ stored });
    await on(named(wrapper, 'Creados por tema').element, pointer('pointerdown', 300, 400));
    await on(window, pointer('pointermove', 900, 400));
    await settle();
    expect(places(wrapper)).toMatchObject({ 'Por empresa': [0, 0, 12, 8] });
    await on(window, pointer('pointerup', 900, 400));
    expect(places(wrapper)).toEqual({ 'Por empresa': [0, 0, 12, 8], 'Creados por tema': [12, 0, 12, 8] });
  });

  it('change their size from any edge or corner, with the other side still', async () => {
    const wrapper = await show({ stored });
    expect(named(wrapper, 'Por empresa').findAll('[data-edge]').map((edge) => edge.attributes('data-edge')).sort()).toEqual(['b', 'bl', 'br', 'l', 'r', 't', 'tl', 'tr']);
    await on(named(wrapper, 'Por empresa').get('[data-edge="bl"]').element, pointer('pointerdown', 600, 700));
    await on(window, pointer('pointermove', 700, 772));
    await on(window, pointer('pointerup', 700, 772));
    expect(places(wrapper)).toEqual({ 'Creados por tema': [0, 0, 12, 8], 'Por empresa': [14, 0, 10, 10] });
  });

  it('go back where they were with Escape, and a press that does not move changes nothing', async () => {
    const wrapper = await show({ stored });
    const card = named(wrapper, 'Creados por tema').element;
    await on(card, pointer('pointerdown', 300, 400));
    await on(window, pointer('pointermove', 900, 400));
    await settle();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await on(window, pointer('pointerup', 900, 400));
    await on(card, pointer('pointerdown', 300, 400));
    await on(window, pointer('pointerup', 302, 401));
    expect(places(wrapper)).toEqual({ 'Creados por tema': [0, 0, 12, 8], 'Por empresa': [12, 0, 12, 8] });
    expect(wrapper.get(part('undo')).attributes('disabled')).toBeDefined();
  });

  it('wait for a finger to stay before they follow it, so that the page still scrolls', async () => {
    const wrapper = await show({ stored });
    const card = named(wrapper, 'Creados por tema').element;
    const touch = { pointerType: 'touch' };
    await on(card, pointer('pointerdown', 300, 400, touch));
    await on(window, pointer('pointermove', 300, 760, touch));
    await on(window, pointer('pointerup', 300, 760, touch));
    expect(places(wrapper)['Creados por tema']).toEqual([0, 0, 12, 8]);
    await on(card, pointer('pointerdown', 300, 400, touch));
    vi.advanceTimersByTime(400);
    await on(window, pointer('pointermove', 300, 760, touch));
    await on(window, pointer('pointerup', 300, 760, touch));
    expect(places(wrapper)['Creados por tema']).toEqual([0, 10, 12, 8]);
  });

  it('scroll the page near its end only on the way there, and only as far as the dashboard goes', async () => {
    const scroll = vi.spyOn(window, 'scrollBy').mockImplementation(() => undefined);
    const wrapper = await show({ stored });
    const grid = wrapper.get('.dash-grid__cells').element;
    const box = (bottom: number) => ({ top: 0, left: 0, right: 1188, bottom, width: 1188, height: bottom, x: 0, y: 0, toJSON: () => undefined });
    const bounds = vi.spyOn(grid, 'getBoundingClientRect').mockReturnValue(box(3000));
    const scrolled = async (from: number, to: number) => {
      scroll.mockClear();
      await on(named(wrapper, 'Creados por tema').element, pointer('pointerdown', 300, from));
      await on(window, pointer('pointermove', 300, to));
      await settle();
      await on(window, pointer('pointercancel', 300, to));
      return scroll.mock.calls.length > 0;
    };
    expect(await scrolled(1000, 1990)).toBe(true);
    expect(await scrolled(1999, 1980)).toBe(false);
    bounds.mockReturnValue(box(1900));
    expect(await scrolled(1000, 1990)).toBe(false);
  });

  it('are not taken by their menu, nor by another button of the mouse', async () => {
    const wrapper = await show({ stored });
    for (const [target, more] of [[named(wrapper, 'Por empresa').get(part('card-menu')).element, {}], [named(wrapper, 'Por empresa').element, { button: 2 }]] as const) {
      await on(target, pointer('pointerdown', 300, 400, more));
      await on(window, pointer('pointermove', 300, 760, more));
      expect(wrapper.find(part('landing')).exists()).toBe(false);
      await on(window, pointer('pointerup', 300, 760, more));
    }
  });
});

describe('a dashboard that exists', () => {
  it('is replaced whole at the version that was read', async () => {
    const wrapper = await show({ stored });
    await choose(wrapper, 'Creados por tema', 'card-drop');
    await save(wrapper);
    expect(sent('PUT')).toEqual([[`${LIST}/d1`, { method: 'PUT', body: { name: 'Soporte', periodDays: 7, minimumRole: 'AGENT', cards: [other], expectedVersion: 3 } }]]);
    expect(wrapper.emitted('saved')).toEqual([['d1']]);
  });

  const rename = async (wrapper: VueWrapper, name: string) => {
    await press(wrapper, part('settings'));
    await field(wrapper, 'Nombre').setValue(name);
    await apply(wrapper);
  };

  it('keeps what was typed when somebody else saved first, and lets one version win on purpose', async () => {
    const theirs = { ...stored, name: 'Soporte de ellos', version: 4 };
    answer = (url, { method }) => (url.endsWith('/preview') ? reportResult() : method === 'PUT' ? problem('CONCURRENT_MODIFICATION') : theirs);
    const wrapper = await show({ stored });
    await rename(wrapper, 'Soporte mío');
    await save(wrapper);
    expect(wrapper.get(part('conflict')).text()).toContain('Otra persona cambió este tablero mientras lo editabas');
    expect(wrapper.get(part('editor-about')).text()).toContain('Soporte mío');
    answer = () => ({ id: 'd1', version: 5 });
    await save(wrapper);
    expect(sent('PUT').at(-1)?.[1]?.body).toMatchObject({ name: 'Soporte mío', expectedVersion: 4 });
  });

  it('takes the version of the other person when asked, with nothing of the old one to undo', async () => {
    answer = (url, { method }) => (url.endsWith('/preview') ? reportResult() : method === 'PUT' ? problem('CONCURRENT_MODIFICATION') : { ...stored, name: 'Soporte de ellos', version: 4 });
    const wrapper = await show({ stored });
    await rename(wrapper, 'Soporte mío');
    await save(wrapper);
    await press(wrapper, part('conflict-load'));
    expect(wrapper.get(part('editor-about')).text()).toContain('Soporte de ellos');
    expect(wrapper.find(part('conflict')).exists()).toBe(false);
    expect(wrapper.get(part('undo')).attributes('disabled')).toBeDefined();
    expect(wrapper.emitted('dirty')?.at(-1)).toEqual([false]);
  });

  it('stops at twelve cards', async () => {
    const twelve = Array.from({ length: 12 }, (_, at) => reportCard({ id: `c${at}`, place: { x: 0, y: at * 8, w: 12, h: 8 } }));
    const wrapper = await show({ stored: { ...stored, cards: twelve } });
    expect(wrapper.get(part('add-card')).attributes('disabled')).toBeDefined();
    expect(wrapper.text()).toContain('El tablero ya tiene 12 tarjetas, el máximo.');
  });
});

describe('the figures of a card that is being written', () => {
  const settle = async () => {
    vi.advanceTimersByTime(500);
    await flushPromises();
  };
  const definition = { title: 'Creados por tema', measure: 'TICKETS_CREATED', hours: null, groupings: [{ by: 'TOPIC' }], filters: [], shape: 'BARS' };
  const one = { ...stored, cards: [first] };

  it('are of the card as it is now, for the days of the dashboard, and asked once after several changes', async () => {
    const wrapper = await show({ stored: one });
    expect(previews()).toEqual([{ from: '2026-12-25', to: '2026-12-31', card: definition }]);
    api.mockClear();
    await choose(wrapper, 'Creados por tema', 'card-edit');
    await field(wrapper, 'Qué mide').setValue('RESOLUTION_TIME');
    await field(wrapper, 'Agrupar por').setValue('STATUS');
    await settle();
    expect(previews().at(-1)).toMatchObject({ card: { measure: 'RESOLUTION_TIME', hours: 'BUSINESS', groupings: [{ by: 'STATUS' }] } });
    expect(previews()).toHaveLength(2);
  });

  it('are not asked for a new title, nor with a filter that has no value yet', async () => {
    const wrapper = await show({ stored: one });
    await choose(wrapper, 'Creados por tema', 'card-edit');
    api.mockClear();
    await field(wrapper, 'Título').setValue('Otro título');
    await field(wrapper, 'Añadir un filtro').setValue('ASSIGNEE');
    await settle();
    expect(previews()).toHaveLength(0);
    expect(wrapper.text()).toContain('los demás no verán esta tarjeta');
    await field(wrapper, 'Ana Pérez').setValue(true);
    await settle();
    expect(previews().at(-1)).toMatchObject({ card: { filters: [{ by: 'ASSIGNEE', values: ['a1'] }] } });
  });

  it('open no tickets, in the form or on the dashboard: nothing is saved yet', async () => {
    answer = () => reportResult({ total: { count: 8 } });
    const wrapper = await show({ stored: { ...stored, cards: [reportCard({ title: 'Cifra', groupings: [], shape: 'FIGURE' })] } });
    await choose(wrapper, 'Cifra', 'card-edit');
    expect(wrapper.get(part('card-preview')).text()).toContain('8');
    expect(named(wrapper, 'Cifra').text()).toContain('8');
    expect(wrapper.find(part('report-mark')).exists()).toBe(false);
  });
});

describe('a dashboard of several products (ADR-0192 §8)', () => {
  const SEVERAL = '/api/report-dashboards';
  const products: ReportableProduct[] = [{ id: 'n', name: 'Norte', administers: true }, { id: 's', name: 'Sur', administers: true }, { id: 'w', name: 'Oeste', administers: false }];
  const { id, name, periodDays, minimumRole, version, createdAt, updatedAt } = stored;
  const ofTwo = { id, name, periodDays, minimumRole, version, createdAt, updatedAt, productIds: ['n', 's'], cards: [reportCard({ title: 'Por producto', groupings: [{ by: 'OWN_PRODUCT' }], place: { x: 0, y: 0, w: 12, h: 8 } })] };
  const open = (more: { stored?: StoredDashboard } = {}) => show({ url: SEVERAL, products, ...more });
  const choice = (wrapper: VueWrapper, name: string) => field(wrapper, name);
  const roles = (wrapper: VueWrapper) => field(wrapper, 'Quién lo ve').findAll('option').map((option) => option.attributes('value'));

  it('asks for two products or more with its name, and is created with them in the order they were chosen', async () => {
    const wrapper = await open();
    await field(wrapper, 'Nombre').setValue('Operación');
    await choice(wrapper, 'Sur').setValue(true);
    await apply(wrapper);
    expect(wrapper.get('dialog[open]').text()).toContain('Elige al menos dos productos.');
    await choice(wrapper, 'Norte').setValue(true);
    expect(wrapper.get('dialog[open]').text()).toContain('Los días se cuentan en la zona horaria de Sur.');
    await apply(wrapper);
    await press(wrapper, part('add-card'));
    expect(wrapper.find('[data-kind="byTopic"]').exists()).toBe(false);
    await press(wrapper, '[data-kind="byProduct"]');
    expect(previews().at(-1)).toMatchObject({ productIds: ['s', 'n'], card: { groupings: [{ by: 'OWN_PRODUCT' }] } });
    await save(wrapper);
    expect(sent('POST')).toMatchObject([[SEVERAL, { body: { name: 'Operación', productIds: ['s', 'n'], minimumRole: 'SUPERVISOR' } }]]);
  });

  it('takes no card before its products, which every one is computed over', async () => {
    const wrapper = await open();
    await press(wrapper, `dialog[open] ${part('cancel')}`);
    expect(wrapper.text()).toContain('Elige los productos del tablero');
    expect(wrapper.find(part('add-card-end')).exists()).toBe(false);
    await press(wrapper, part('choose-products'));
    expect(wrapper.get('dialog[open]').text()).toContain('Productos');
  });

  it('is only for administrators when who writes it is one in all its products', async () => {
    const wrapper = await open({ stored: { ...ofTwo, minimumRole: 'PRODUCT_ADMIN' } });
    await press(wrapper, part('settings'));
    expect(roles(wrapper)).toContain('PRODUCT_ADMIN');
    await choice(wrapper, 'Oeste').setValue(true);
    expect(roles(wrapper)).toEqual(['VIEWER', 'AGENT', 'SUPERVISOR']);
    await apply(wrapper);
    await save(wrapper);
    expect(sent('PUT')).toMatchObject([[`${SEVERAL}/d1`, { body: { productIds: ['n', 's', 'w'], minimumRole: 'SUPERVISOR' } }]]);
  });

  it('asks for its figures again when its products change, and can go back', async () => {
    const wrapper = await open({ stored: ofTwo });
    const asked = previews().length;
    await press(wrapper, part('settings'));
    await choice(wrapper, 'Oeste').setValue(true);
    await apply(wrapper);
    expect(previews().slice(asked)).toMatchObject([{ productIds: ['n', 's', 'w'] }]);
    await press(wrapper, part('undo'));
    expect(previews().at(-1)).toMatchObject({ productIds: ['n', 's'] });
  });

  it('is still saved with the one product it was left with, as the others were deleted', async () => {
    const wrapper = await open({ stored: { ...ofTwo, productIds: ['n'] } });
    await press(wrapper, part('settings'));
    await field(wrapper, 'Nombre').setValue('Norte');
    await apply(wrapper);
    await save(wrapper);
    expect(sent('PUT')).toMatchObject([[`${SEVERAL}/d1`, { body: { name: 'Norte', productIds: ['n'] } }]]);
  });
});
