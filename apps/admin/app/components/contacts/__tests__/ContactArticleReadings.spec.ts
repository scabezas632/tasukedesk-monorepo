// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReaderDataList } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import ContactArticleReadings from '../ContactArticleReadings.vue';

/** ADR-0170 §10: who administers a product sees how much its academy keeps of a contact, and erases it. */
const ANA = '9d8f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a10';
const BETO = '9d8f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a11';
const PRODUCTS = [
  { id: 'p1', name: 'Obra Pro' },
  { id: 'p2', name: 'Bodega' },
];
const copy = es.contacts.articleReadings;
const refusal = (code: string) => Object.assign(new Error(code), { data: { data: { code } } });

let api: ReturnType<typeof vi.fn>;
let kept: Record<string, ReaderDataList['items']>;
let read: () => Promise<ReaderDataList>;
let erase: () => Promise<void>;
beforeEach(() => {
  kept = { [ANA]: [{ productId: 'p1', readings: 3, completed: 2, passed: 1, attempts: 4, certificates: 1 }, { productId: 'p2', readings: 1, completed: 0, passed: 0, attempts: 0, certificates: 0 }] };
  read = () => Promise.resolve({ items: kept[ANA] ?? [] });
  erase = () => Promise.resolve();
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (options?.method === 'DELETE') return erase();
    return url === `/api/knowledge/readers/${ANA}` ? read() : Promise.resolve({ items: [] });
  });
  Object.assign(globalThis, { useApi: () => api });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountSection = (products = PRODUCTS) => mount(ContactArticleReadings, { props: { contactId: ANA, name: 'Ana Rojas', products }, attachTo: document.body });
type Section = ReturnType<typeof mountSection>;
const section = (wrapper: Section) => wrapper.find('[data-part="contact-article-readings"]');
const rows = (wrapper: Section) => wrapper.findAll('[data-part="kept-readings"]');
const erasures = () => api.mock.calls.filter(([, options]) => (options as { method?: string } | undefined)?.method === 'DELETE').map(([url]) => url as string);
/** Asks to erase what the first product keeps, up to its confirmation. */
const ask = async (wrapper: Section): Promise<void> => {
  await rows(wrapper)[0]?.get('button').trigger('click');
};
const confirm = async (wrapper: Section): Promise<void> => {
  await wrapper.get('dialog form').trigger('submit');
  await flushPromises();
};

describe('ContactArticleReadings', () => {
  it('says how much each product keeps, and names the product in what each button erases', async () => {
    const wrapper = mountSection();
    await flushPromises();
    expect(rows(wrapper).map((row) => [...row.element.children].map((cell) => cell.textContent?.trim()))).toEqual([
      ['Obra Pro', '3 lecturas, 2 completados, 4 intentos de examen, 1 examen aprobado, 1 certificado', copy.erase],
      ['Bodega', '1 lectura', copy.erase],
    ]);
    expect(rows(wrapper).map((row) => row.get('button').attributes('aria-label'))).toEqual(['Borrar lo que leyó, completó y aprobó en Obra Pro', 'Borrar lo que leyó, completó y aprobó en Bodega']);
    wrapper.unmount();
  });

  it.each([
    ['1 completado', { completed: 1 }],
    ['2 exámenes aprobados', { passed: 2 }],
    ['1 intento de examen', { attempts: 1 }],
    ['2 certificados', { certificates: 2 }],
  ])('still offers to erase the rest once their readings are gone: %s (ADR-0170 §10)', async (said, left) => {
    kept = { [ANA]: [{ productId: 'p1', readings: 0, completed: 0, passed: 0, attempts: 0, certificates: 0, ...left }] };
    const wrapper = mountSection();
    await flushPromises();
    expect(rows(wrapper).map((row) => row.element.children[1]?.textContent?.trim())).toEqual([said]);
    wrapper.unmount();
  });

  it('asks nothing for who administers no product, and shows nothing when nothing is kept', async () => {
    const outsider = mountSection([]);
    await flushPromises();
    expect(api).not.toHaveBeenCalled();
    expect(section(outsider).exists()).toBe(false);
    outsider.unmount();
    kept = {};
    const wrapper = mountSection();
    await flushPromises();
    expect(section(wrapper).exists()).toBe(false);
    wrapper.unmount();
  });

  it('erases nothing until it is confirmed', async () => {
    const wrapper = mountSection();
    await flushPromises();
    await ask(wrapper);
    expect(wrapper.get('dialog').text()).toContain('Ana Rojas');
    expect(wrapper.get('dialog').text()).toContain('Obra Pro');
    await wrapper.get('dialog [data-part="cancel"]').trigger('click');
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    expect(erasures()).toEqual([]);
    wrapper.unmount();
  });

  it('erases what that product keeps, says so and stays where the agent was, to the last one', async () => {
    const wrapper = mountSection();
    await flushPromises();
    erase = () => {
      kept = { [ANA]: (kept[ANA] ?? []).slice(1) };
      return Promise.resolve();
    };
    await ask(wrapper);
    await confirm(wrapper);
    expect(erasures()).toEqual([`/api/knowledge/products/p1/readers/${ANA}`]);
    expect(rows(wrapper)).toHaveLength(1);
    expect(wrapper.get('[data-part="readings-erased"]').text()).toBe('Se borró lo que la academia de Obra Pro guardaba de Ana Rojas.');
    expect(document.activeElement).toBe(section(wrapper).get('h2').element);

    await ask(wrapper);
    await confirm(wrapper);
    expect(rows(wrapper)).toHaveLength(0);
    expect(wrapper.get('[data-part="readings-erased"]').text()).toContain('Bodega');
    wrapper.unmount();
  });

  it('says why it could not erase, and can be asked again', async () => {
    const wrapper = mountSection();
    await flushPromises();
    erase = () => Promise.reject(refusal('ARTICLE_NOT_ALLOWED'));
    await ask(wrapper);
    await confirm(wrapper);
    expect(wrapper.get('dialog [data-part="error"]').text()).toBe(es.errors.ARTICLE_NOT_ALLOWED);
    expect(rows(wrapper)).toHaveLength(2);
    erase = () => Promise.resolve();
    await confirm(wrapper);
    expect(erasures()).toHaveLength(2);
    expect(wrapper.find('dialog[open]').exists()).toBe(false);
    wrapper.unmount();
  });

  // Nothing on screen would be taken for «nothing is kept», which here is an answer somebody may be giving to a customer.
  it('says that it could not be read, and reads it again', async () => {
    read = () => Promise.reject(refusal('INTERNAL_ERROR'));
    const wrapper = mountSection();
    await flushPromises();
    expect(section(wrapper).text()).toContain(copy.failed);
    read = () => Promise.resolve({ items: kept[ANA] ?? [] });
    await section(wrapper).get('[data-part="retry"]').trigger('click');
    await flushPromises();
    expect(section(wrapper).text()).not.toContain(copy.failed);
    expect(rows(wrapper)).toHaveLength(2);
    wrapper.unmount();
  });

  it('forgets one contact when the page goes to the next', async () => {
    const wrapper = mountSection();
    await flushPromises();
    await wrapper.setProps({ contactId: BETO, name: 'Beto Soto' });
    await flushPromises();
    expect(section(wrapper).exists()).toBe(false);
    wrapper.unmount();
  });
});
