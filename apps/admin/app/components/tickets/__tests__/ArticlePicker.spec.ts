// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArticleLink } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import ArticlePicker from '../ArticlePicker.vue';

const article = (id: string, overrides: Partial<ArticleLink> = {}): ArticleLink => ({ id, title: `Artículo ${id}`, summary: `De qué trata ${id}`, url: `https://app.example.com/?tasuke-article=${id}`, matchesTopic: false, ...overrides });
const [keys, invoices, invite] = [article('a1', { matchesTopic: true }), article('a2'), article('a3')];
const LINKS = '/api/knowledge/products/p1/article-links';

/** ADR-0170 §4, «Insertar artículo»: what the academy of the product has for the customer who is being answered. */
describe('the articles a reply may link', () => {
  const api = vi.fn();
  (globalThis as Record<string, unknown>).$fetch = api;
  const mounted: Array<{ unmount: () => void }> = [];
  const open = async () => {
    const wrapper = mount(ArticlePicker, { props: { source: { productId: 'p1', topicId: 't1' }, offered: [keys, invoices] }, attachTo: document.body });
    mounted.push(wrapper);
    await flushPromises();
    return wrapper;
  };
  const search = async (wrapper: Awaited<ReturnType<typeof open>>, text: string) => {
    await wrapper.get('input[role="combobox"]').setValue(text);
    await flushPromises();
  };
  const titles = (wrapper: Awaited<ReturnType<typeof open>>) => wrapper.findAll('[data-part="article-option"] [data-part="title"]').map((title) => title.text());
  afterEach(() => {
    api.mockReset();
    for (const wrapper of mounted.splice(0)) wrapper.unmount();
  });

  it('are those offered as it opens, each with what it is about, and the first one ready to insert', async () => {
    const wrapper = await open();
    expect(api).not.toHaveBeenCalled();
    expect(titles(wrapper)).toEqual(['Artículo a1', 'Artículo a2']);
    const [first, second] = wrapper.findAll('[role="option"]');
    expect(first?.text()).toContain('De qué trata a1');
    expect(first?.text()).toContain(es.tickets.articles.topic);
    expect(second?.text()).not.toContain(es.tickets.articles.topic);
    expect(document.activeElement).toBe(wrapper.get('input[role="combobox"]').element);
    await wrapper.get('input[role="combobox"]').trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('insert')).toEqual([[keys]]);
  });

  it('are looked for in what they say, with the words in the body, and are the offered ones again without them', async () => {
    api.mockResolvedValue({ items: [invite] });
    const wrapper = await open();
    await search(wrapper, ' invitar ');
    expect(api).toHaveBeenCalledExactlyOnceWith(LINKS, { method: 'POST', body: { q: 'invitar', topicId: 't1' } });
    expect(titles(wrapper)).toEqual(['Artículo a3']);
    await wrapper.get('[role="option"]').trigger('click');
    expect(wrapper.emitted('insert')).toEqual([[invite]]);
    await search(wrapper, '  ');
    expect(api).toHaveBeenCalledOnce();
    expect(titles(wrapper)).toEqual(['Artículo a1', 'Artículo a2']);
  });

  it('shows the answer to the last words, whichever arrives last', async () => {
    let first: (list: { items: ArticleLink[] }) => void = () => undefined;
    api.mockReturnValueOnce(new Promise((resolve) => (first = resolve))).mockResolvedValueOnce({ items: [invoices] });
    const wrapper = await open();
    await search(wrapper, 'inv');
    expect(wrapper.get('[data-part="picker-status"]').text()).toBe(es.tickets.articles.loading);
    await search(wrapper, 'factura');
    first({ items: [invite] });
    await flushPromises();
    expect(titles(wrapper)).toEqual(['Artículo a2']);
  });

  it('says that none has those words, or why they could not be looked for', async () => {
    api.mockResolvedValueOnce({ items: [] }).mockRejectedValueOnce({ data: { data: { code: 'ARTICLE_NOT_ALLOWED' } } });
    const wrapper = await open();
    await search(wrapper, 'nada');
    expect(wrapper.get('[data-part="picker-status"]').text()).toBe(es.tickets.articles.empty);
    await search(wrapper, 'nada más');
    expect(wrapper.get('[role="alert"]').text()).toBe(es.errors.ARTICLE_NOT_ALLOWED);
    expect(titles(wrapper)).toEqual([]);
  });

  it('closes with Escape, which goes no further', async () => {
    const wrapper = await open();
    const escaped = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true });
    const heard = vi.fn();
    document.body.addEventListener('keydown', heard, { once: true });
    wrapper.get('input[role="combobox"]').element.dispatchEvent(escaped);
    expect(wrapper.emitted('close')).toHaveLength(1);
    expect(heard).not.toHaveBeenCalled();
  });
});
