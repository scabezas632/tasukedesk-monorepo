// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ContactArticleReading, ReaderDataList } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { formatDateTime } from '../../../utils/format';
import ContactAcademyCard from '../ContactAcademyCard.vue';

/** ADR-0170 §10: what a contact read in the academy, for anybody with a role in Desk in the product; how much is kept, and its erasure, for who administers it. */
const ANA = '9d8f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a10';
const BETO = '9d8f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a11';
const READ_AT = '2026-12-25T14:53:00.000Z';
const OBRA = { id: 'p1', name: 'Obra Pro', administered: true };
const BODEGA = { id: 'p2', name: 'Bodega', administered: false };
const copy = es.contacts.articleReadings;
const answers = es.tickets.detail.articleReadings;
const refusal = (code: string) => Object.assign(new Error(code), { data: { data: { code } } });
const reading = (articleId: string, title: string, overrides: Partial<ContactArticleReading> = {}): ContactArticleReading => ({ productId: 'p1', articleId, title, place: 'REQUEST', readAt: READ_AT, resolved: null, published: true, completed: false, ...overrides });
const nothing = { readings: 0, completed: 0, passed: 0, attempts: 0, certificates: 0 };

let api: ReturnType<typeof vi.fn>;
let read: ContactArticleReading[];
let kept: ReaderDataList['items'];
let readings: () => Promise<{ items: ContactArticleReading[] }>;
let counts: () => Promise<ReaderDataList>;
let erase: () => Promise<void>;
beforeEach(() => {
  read = [
    reading('a1', 'Recuperar el acceso', { resolved: false, completed: true }),
    reading('a2', 'Usuario no encontrado', { place: 'ACADEMY', resolved: true, completed: true }),
    reading('a3', 'Entrar con el correo anterior', { published: false }),
  ];
  kept = [{ productId: 'p1', ...nothing, readings: 3, completed: 1, certificates: 1 }];
  readings = () => Promise.resolve({ items: read });
  counts = () => Promise.resolve({ items: kept });
  erase = () => Promise.resolve();
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (options?.method === 'DELETE') return erase();
    if (url === `/api/knowledge/readers/${ANA}/readings`) return readings();
    if (url === `/api/knowledge/readers/${ANA}`) return counts();
    return Promise.resolve({ items: [] });
  });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };
const mountCard = (products: readonly (typeof OBRA)[] = [OBRA]) => mount(ContactAcademyCard, { props: { contactId: ANA, name: 'Ana Rojas', products }, attachTo: document.body, global: { stubs: { NuxtLink } } });
type Card = ReturnType<typeof mountCard>;
const loaded = async (products?: readonly (typeof OBRA)[]): Promise<Card> => {
  const wrapper = mountCard(products);
  await flushPromises();
  return wrapper;
};
const cards = (wrapper: Card) => wrapper.findAll('[data-part="contact-academy"]');
const rows = (wrapper: Card) => wrapper.findAll('[data-part="academy-reading"]');
const eraser = (wrapper: Card) => wrapper.find('[data-part="academy-erase"]');
const retention = (card: ReturnType<typeof cards>[number]): string => card.get('[data-part="academy-retention"]').text();
const text = (part: { text: () => string }): string => part.text().replace(/\s+/g, ' ');
const nameOf = (card: ReturnType<typeof cards>[number]): string => text(card.get(`[id="${card.attributes('aria-labelledby') ?? ''}"]`));
const asked = () => api.mock.calls.map(([url, options]) => `${(options as { method?: string } | undefined)?.method ?? 'GET'} ${String(url)}`);
const confirm = async (wrapper: Card): Promise<void> => {
  await wrapper.get('dialog form').trigger('submit');
  await flushPromises();
};

describe('ContactAcademyCard', () => {
  it('asks for the readings for any role in Desk, and for the counts only for who administers a product', async () => {
    (await loaded([BODEGA])).unmount();
    expect(asked()).toEqual([`GET /api/knowledge/readers/${ANA}/readings`]);
    api.mockClear();
    (await loaded([OBRA, BODEGA])).unmount();
    expect(asked()).toEqual([`GET /api/knowledge/readers/${ANA}/readings`, `GET /api/knowledge/readers/${ANA}`]);
    api.mockClear();
    (await loaded([])).unmount();
    expect(asked()).toEqual([]);
  });

  it('says what they read last in the product, each with its answer, whether they completed it and when', async () => {
    const wrapper = await loaded();
    const [card] = cards(wrapper);
    expect(card?.get('h2').text()).toBe(copy.title);
    expect(card?.text()).toContain(copy.text.replace('{product}', 'Obra Pro'));
    const when = formatDateTime(READ_AT, 'es');
    expect(rows(wrapper).map((row) => [...row.element.children].map((cell) => cell.textContent?.trim()))).toEqual([
      ['Recuperar el acceso', answers.answer.no, copy.completedMark, when],
      ['Usuario no encontrado', answers.academy.yes, copy.completedMark, when],
      ['Entrar con el correo anterior', answers.unpublished.replace('{answer}', answers.answer.none), '', when],
    ]);
    expect(rows(wrapper).map((row) => row.find('a').exists())).toEqual([true, true, false]);
    expect(rows(wrapper)[0]?.get('a').attributes('href')).toBe('/dojo/articles/a1');
    expect(rows(wrapper).map((row) => row.get('[data-part="answer-mark"]').attributes('data-tone'))).toEqual(['warning', 'success', 'none']);
    wrapper.unmount();
  });

  it('is one card per product, in the order of the products of the agent, and their names tell them apart', async () => {
    read = [reading('b1', 'De bodega', { productId: 'p2' }), ...read];
    const wrapper = await loaded([OBRA, BODEGA]);
    expect(cards(wrapper).map(nameOf)).toEqual([`${copy.title}, Obra Pro`, `${copy.title}, Bodega`]);
    expect(cards(wrapper).map((card) => card.findAll('[data-part="academy-reading"]').length)).toEqual([3, 1]);
    wrapper.unmount();
  });

  it('says what is erased by itself of what each one can see, and offers to erase only to the administrator of that product', async () => {
    read = [reading('b1', 'De bodega', { productId: 'p2' }), ...read];
    const wrapper = await loaded([OBRA, BODEGA]);
    expect(cards(wrapper).map((card) => [retention(card), card.find('[data-part="academy-erase"]').exists()])).toEqual([[copy.keptRetention, true], [copy.retention, false]]);
    expect(eraser(wrapper).text()).toBe(copy.erase);
    expect(eraser(wrapper).attributes('aria-label')).toBe(copy.eraseDataOf.replace('{product}', 'Obra Pro'));
    wrapper.unmount();
  });

  it('shows nothing while it loads, nor when they read nothing and nothing is kept', async () => {
    readings = () => new Promise(() => undefined);
    const loading = await loaded();
    expect(loading.text()).toBe('');
    loading.unmount();
    [readings, read, kept] = [() => Promise.resolve({ items: [] }), [], []];
    const wrapper = await loaded();
    expect(wrapper.text()).toBe('');
    wrapper.unmount();
  });

  it('says in the dialog how much is kept, over the question, and erases nothing until confirmed', async () => {
    const wrapper = await loaded();
    await eraser(wrapper).trigger('click');
    const dialog = text(wrapper.get('dialog'));
    expect(dialog).toContain('Guarda 3 lecturas, 1 completado y 1 certificado.');
    expect(dialog.indexOf('Guarda 3')).toBeLessThan(dialog.indexOf(copy.question.slice(0, 20)));
    expect(dialog).toContain('Ana Rojas');
    await wrapper.get('dialog [data-part="cancel"]').trigger('click');
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(asked().filter((call) => call.startsWith('DELETE'))).toEqual([]);
    wrapper.unmount();
  });

  it('erases what that product keeps, says so and takes the focus to the card', async () => {
    const wrapper = await loaded();
    erase = () => {
      [read, kept] = [[], []];
      return Promise.resolve();
    };
    await eraser(wrapper).trigger('click');
    await confirm(wrapper);
    expect(asked()).toContain(`DELETE /api/knowledge/products/p1/readers/${ANA}`);
    expect(rows(wrapper)).toHaveLength(0);
    expect(eraser(wrapper).exists()).toBe(false);
    expect(wrapper.get('[data-part="academy-erased"]').text()).toBe('Se borró lo que la academia de Obra Pro guardaba de Ana Rojas.');
    expect(document.activeElement).toBe(cards(wrapper)[0]?.get('h2').element);
    wrapper.unmount();
  });

  it('says why it could not erase, and can be asked again', async () => {
    const wrapper = await loaded();
    erase = () => Promise.reject(refusal('ARTICLE_NOT_ALLOWED'));
    await eraser(wrapper).trigger('click');
    await confirm(wrapper);
    expect(wrapper.get('dialog [data-part="error"]').text()).toBe(es.errors.ARTICLE_NOT_ALLOWED);
    expect(rows(wrapper)).toHaveLength(3);
    erase = () => Promise.resolve();
    await confirm(wrapper);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    wrapper.unmount();
  });

  it.each([
    ['1 completado', { completed: 1 }],
    ['2 exámenes aprobados', { passed: 2 }],
    ['1 intento de examen', { attempts: 1 }],
    ['2 certificados', { certificates: 2 }],
  ])('tells the administrator what is kept once the readings are gone, and lets them erase it: %s', async (said, left) => {
    [read, kept] = [[], [{ productId: 'p1', ...nothing, ...left }]];
    const wrapper = await loaded();
    expect(wrapper.get('[data-part="academy-kept"]').text()).toBe(copy.keptOnly.replace('{kept}', said));
    expect(cards(wrapper).map(retention)).toEqual([copy.keptRetention]);
    expect(eraser(wrapper).exists()).toBe(true);
    wrapper.unmount();
  });

  it('gives no card without readings to who does not administer the product', async () => {
    [read, kept] = [[], [{ productId: 'p2', ...nothing, completed: 1 }]];
    const wrapper = await loaded([BODEGA]);
    expect(wrapper.text()).toBe('');
    wrapper.unmount();
  });

  it.each(['readings', 'counts'] as const)('says once that it could not be read when the %s fail, and reads it again', async (which) => {
    const fail = () => Promise.reject(refusal('INTERNAL_ERROR'));
    const whole = { readings, counts };
    if (which === 'readings') readings = fail;
    else counts = fail;
    const wrapper = await loaded();
    expect(wrapper.text().split(copy.failed)).toHaveLength(2);
    expect(rows(wrapper)).toHaveLength(0);
    ({ readings, counts } = whole);
    await wrapper.get('[data-part="retry"]').trigger('click');
    await flushPromises();
    expect(wrapper.text()).not.toContain(copy.failed);
    expect(rows(wrapper)).toHaveLength(3);
    wrapper.unmount();
  });

  it('starts over for another contact, and an answer that arrives late never wins', async () => {
    let answer: (value: { items: ContactArticleReading[] }) => void = () => undefined;
    readings = () => new Promise((resolve) => (answer = resolve));
    const wrapper = await loaded();
    await wrapper.setProps({ contactId: BETO, name: 'Beto Soto' });
    await flushPromises();
    answer({ items: read });
    await flushPromises();
    expect(wrapper.text()).toBe('');
    wrapper.unmount();
  });
});
