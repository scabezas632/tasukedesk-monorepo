// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ArticleLink, TicketArticleReading } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import ArticlePicker from '../ArticlePicker.vue';

const article = (id: string, overrides: Partial<ArticleLink> = {}): ArticleLink => ({ id, title: `Artículo ${id}`, summary: `De qué trata ${id}`, url: `https://app.example.com/?tasuke-article=${id}`, matchesTopic: false, language: 'es', translations: [], ...overrides });
const [keys, invoices, invite] = [article('a1', { matchesTopic: true }), article('a2'), article('a3')];
const LINKS = '/api/knowledge/products/p1/article-links';

/** ADR-0170 §4, «Insertar artículo»: what the academy of the product has for the customer who is being answered. */
describe('the articles a reply may link', () => {
  const api = vi.fn();
  (globalThis as Record<string, unknown>).$fetch = api;
  const mounted: Array<{ unmount: () => void }> = [];
  const open = async (offered: readonly ArticleLink[] = [keys, invoices], readings: readonly TicketArticleReading[] = []) => {
    const wrapper = mount(ArticlePicker, { props: { source: { productId: 'p1', topicId: 't1' }, offered, readings }, attachTo: document.body });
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

  it('are those offered as it opens, by title, and the first one ready to insert', async () => {
    const wrapper = await open();
    expect(api).not.toHaveBeenCalled();
    expect(titles(wrapper)).toEqual(['Artículo a1', 'Artículo a2']);
    expect(wrapper.text()).not.toContain('De qué trata');
    expect(document.activeElement).toBe(wrapper.get('input[role="combobox"]').element);
    await wrapper.get('input[role="combobox"]').trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('insert')).toEqual([[keys]]);
  });

  const groups = (wrapper: Awaited<ReturnType<typeof open>>) => wrapper.findAll('[role="listbox"] [role="group"]').map((group) => [group.attributes('aria-label'), group.findAll('[data-part="title"]').map((title) => title.text())]);

  it('are grouped under the topic of the ticket and the rest, those of the topic first', async () => {
    const wrapper = await open([invoices, keys, invite]);
    expect(groups(wrapper)).toEqual([
      [es.tickets.articles.topicGroup, ['Artículo a1']],
      [es.tickets.articles.otherGroup, ['Artículo a2', 'Artículo a3']],
    ]);
    await wrapper.get('input[role="combobox"]').trigger('keydown', { key: 'ArrowDown' });
    await wrapper.get('input[role="combobox"]').trigger('keydown', { key: 'Enter' });
    expect(wrapper.emitted('insert')).toEqual([[invoices]]);
  });

  it('have no groups while none is of the topic of the ticket', async () => {
    const wrapper = await open([invoices, invite]);
    expect(groups(wrapper)).toEqual([]);
    expect(titles(wrapper)).toEqual(['Artículo a2', 'Artículo a3']);
  });

  const read = (articleId: string, resolved: boolean | null): TicketArticleReading => ({ articleId, title: articleId, place: 'REQUEST', readAt: '2026-12-24T12:00:00.000Z', resolved, published: true });

  it('say which ones the customer already read, and whether they helped, as part of each option', async () => {
    const [other, unread] = [article('a4'), article('a5')];
    const wrapper = await open([invoices, invite, other, unread], [read('a2', false), read('a3', true), read('a4', null)]);
    const options = wrapper.findAll('[role="option"]');
    expect(options.map((option) => option.find('[data-part="mark"]').exists() && option.get('[data-part="mark"]').text())).toEqual([es.tickets.articles.readUnsolved, es.tickets.articles.readHelped, es.tickets.articles.read, false]);
    expect(options[0]?.text()).toContain(es.tickets.articles.readUnsolved);
  });

  const chosen = (wrapper: Awaited<ReturnType<typeof open>>) => wrapper.get('[role="option"][aria-selected="true"] [data-part="title"]').text();

  it('open on the first one that did not fail the customer, also after a search', async () => {
    api.mockResolvedValue({ items: [invoices, invite] });
    const wrapper = await open([keys, invoices, invite], [read('a1', false), read('a2', false)]);
    expect(chosen(wrapper)).toBe('Artículo a3');
    await search(wrapper, 'inv');
    expect(chosen(wrapper)).toBe('Artículo a3');
  });

  it('open on the first one when all of them failed the customer', async () => {
    const wrapper = await open([keys, invoices], [read('a1', false), read('a2', false)]);
    expect(chosen(wrapper)).toBe('Artículo a1');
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

  it('offers an article in two languages by each title, the original first, with the same link (ADR-0172 §7)', async () => {
    const both = article('a9', { translations: [{ language: 'en', title: 'Invite your team', summary: 'How to' }] });
    const wrapper = await open([both, invoices]);
    expect(titles(wrapper)).toEqual(['Artículo a9', 'Invite your team', 'Artículo a2']);
    const options = wrapper.findAll('[role="option"]');
    expect(options[0]!.text()).toContain(es.dojo.articles.language.es);
    expect(options[1]!.text()).toContain(es.dojo.articles.language.en);
    expect(options[2]!.text()).not.toContain(es.dojo.articles.language.es);
    await wrapper.get('input[role="combobox"]').trigger('keydown', { key: 'Enter' });
    await options[1]!.trigger('click');
    expect(wrapper.emitted('insert')).toEqual([[both], [{ ...both, title: 'Invite your team' }]]);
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
