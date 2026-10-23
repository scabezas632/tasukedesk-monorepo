// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import QuickReplyPicker from '../QuickReplyPicker.vue';

const offered = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  scope: 'PRODUCT',
  teamId: null,
  teamName: null,
  title: `Respuesta ${id}`,
  shortcut: null,
  text: 'Hola',
  topicIds: [],
  usage: 'ANY',
  attachmentCount: 0,
  matchesTicketTopic: false,
  ...overrides,
});
const rendered = { cannedResponseId: 'r2', text: 'Hola Jane', attachments: [], skipped: [] };
const target = { composer: 'CUSTOMER_REPLY', ticketId: 't1' } as const;
type Exposed = { onKey: (event: KeyboardEvent) => boolean };
const key = (name: string) => new KeyboardEvent('keydown', { key: name, cancelable: true });

describe('the quick reply picker of a composer (ADR-0078 §6)', () => {
  const fetchMock = vi.fn();
  (globalThis as Record<string, unknown>).$fetch = fetchMock;
  afterEach(() => fetchMock.mockReset());

  it('lists the replies the API offers for the composer, each saying where it comes from and how many files it has, in the API order', async () => {
    fetchMock.mockResolvedValueOnce({
      items: [
        offered('r1', { scope: 'TEAM', teamId: 'team-1', teamName: 'Facturación', shortcut: 'reembolso', attachmentCount: 2, matchesTicketTopic: true }),
        offered('r2', { scope: 'PERSONAL' }),
        offered('r3'),
      ],
    });
    const wrapper = mount(QuickReplyPicker, { props: { target }, attachTo: document.body });
    await flushPromises();
    expect(fetchMock).toHaveBeenCalledWith('/api/canned-responses?composer=CUSTOMER_REPLY&ticketId=t1');
    const options = wrapper.findAll('[role="option"]');
    expect(options.map((option) => option.find('[data-part="title"]').text())).toEqual(['Respuesta r1', 'Respuesta r2', 'Respuesta r3']);
    expect(options[0]?.text()).toContain('/reembolso');
    expect(options[0]?.text()).toContain('Equipo Facturación');
    expect(options[0]?.text()).toContain('2 archivos');
    expect(options[0]?.text()).toContain('Tema del ticket');
    expect(options[1]?.text()).toContain('Personal');
    expect(options[2]?.text()).toContain('Producto');
    expect(options[2]?.text()).not.toContain('archivo');
    const search = wrapper.get('input[role="combobox"]');
    expect(document.activeElement).toBe(search.element);
    expect(search.attributes('aria-controls')).toBe(wrapper.get('[role="listbox"]').attributes('id'));
    expect(options[0]?.attributes('aria-selected')).toBe('true');
    expect(search.attributes('aria-activedescendant')).toBe(options[0]?.attributes('id'));
    wrapper.unmount();
  });

  it('searches and filters by scope and team through the API', async () => {
    fetchMock.mockResolvedValue({ items: [offered('r1', { scope: 'TEAM', teamId: 'team-1', teamName: 'Facturación' })] });
    const wrapper = mount(QuickReplyPicker, { props: { target: { composer: 'ESCALATION_NOTE', escalationId: 'e1' } } });
    await flushPromises();
    await wrapper.get('input[role="combobox"]').setValue('reem');
    await flushPromises();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/canned-responses?composer=ESCALATION_NOTE&escalationId=e1&q=reem');
    await wrapper.get('[data-part="scope-filter"] select').setValue('TEAM');
    await flushPromises();
    await wrapper.get('[data-part="team-filter"] select').setValue('team-1');
    await flushPromises();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/canned-responses?composer=ESCALATION_NOTE&escalationId=e1&q=reem&scope=TEAM&teamId=team-1');
  });

  it('moves with the arrows, inserts the chosen one with Enter and closes with Escape', async () => {
    fetchMock.mockResolvedValueOnce({ items: [offered('r1'), offered('r2')] }).mockResolvedValueOnce(rendered);
    const wrapper = mount(QuickReplyPicker, { props: { target } });
    await flushPromises();
    const search = wrapper.get('input[role="combobox"]');
    await search.trigger('keydown', { key: 'ArrowDown' });
    expect(wrapper.findAll('[role="option"]')[1]?.attributes('aria-selected')).toBe('true');
    await search.trigger('keydown', { key: 'ArrowDown' });
    expect(wrapper.findAll('[role="option"]')[0]?.attributes('aria-selected')).toBe('true');
    await search.trigger('keydown', { key: 'ArrowUp' });
    await search.trigger('keydown', { key: 'Enter' });
    await flushPromises();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/canned-responses/r2/render', { method: 'POST', body: { composer: 'CUSTOMER_REPLY', ticketId: 't1' } });
    expect(wrapper.emitted('insert')).toEqual([[rendered]]);
    await search.trigger('keydown', { key: 'Escape' });
    expect(wrapper.emitted('close')).toHaveLength(1);
  });

  it('inserts a reply on a click', async () => {
    fetchMock.mockResolvedValueOnce({ items: [offered('r1'), offered('r2')] }).mockResolvedValueOnce(rendered);
    const wrapper = mount(QuickReplyPicker, { props: { target } });
    await flushPromises();
    await wrapper.findAll('[role="option"]')[1]?.trigger('click');
    await flushPromises();
    expect(wrapper.emitted('insert')).toEqual([[rendered]]);
  });

  // The `/shortcut` typed in the composer: the text field keeps the focus and hands the picker its keys.
  it('follows a shortcut typed in the text, without a search field of its own, and takes its keys from the composer', async () => {
    fetchMock.mockResolvedValue({ items: [offered('r1', { shortcut: 'reembolso' }), offered('r2')] });
    const wrapper = mount(QuickReplyPicker, { props: { target, query: 're', listId: 'qr-list' } });
    await flushPromises();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/canned-responses?composer=CUSTOMER_REPLY&ticketId=t1&q=re');
    expect(wrapper.find('input[role="combobox"]').exists()).toBe(false);
    expect(wrapper.get('[role="listbox"]').attributes('id')).toBe('qr-list');
    expect(wrapper.emitted('highlight')?.at(-1)).toEqual([wrapper.findAll('[role="option"]')[0]?.attributes('id')]);
    await wrapper.setProps({ query: 'reem' });
    await flushPromises();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/canned-responses?composer=CUSTOMER_REPLY&ticketId=t1&q=reem');
    const exposed = wrapper.vm as unknown as Exposed;
    expect(exposed.onKey(key('a'))).toBe(false);
    const down = key('ArrowDown');
    expect(exposed.onKey(down)).toBe(true);
    expect(down.defaultPrevented).toBe(true);
    await flushPromises();
    expect(wrapper.emitted('highlight')?.at(-1)).toEqual([wrapper.findAll('[role="option"]')[1]?.attributes('id')]);
    fetchMock.mockResolvedValueOnce(rendered);
    expect(exposed.onKey(key('Enter'))).toBe(true);
    await flushPromises();
    expect(wrapper.emitted('insert')).toEqual([[rendered]]);
  });

  it('never lets Enter in its search field submit the form around it', async () => {
    fetchMock.mockResolvedValue({ items: [] });
    const wrapper = mount(QuickReplyPicker, { props: { target } });
    await flushPromises();
    const enter = key('Enter');
    wrapper.get('input[role="combobox"]').element.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(true);
  });

  it('lets Enter be a line break when nothing matches the shortcut', async () => {
    fetchMock.mockResolvedValue({ items: [] });
    const wrapper = mount(QuickReplyPicker, { props: { target, query: 'zzz' } });
    await flushPromises();
    expect(wrapper.get('[data-part="picker-status"]').text()).toBe('Ninguna respuesta rápida coincide.');
    expect((wrapper.vm as unknown as Exposed).onKey(key('Enter'))).toBe(false);
  });

  it.each([
    ['CANNED_RESPONSE_INTERNAL_ONLY', 'Esa respuesta rápida es solo para notas internas.'],
    ['CANNED_RESPONSE_NOT_FOUND', 'Esa respuesta rápida ya no existe o no es tuya.'],
  ])('says in words why the API refused to insert it (%s), and stays open', async (code, words) => {
    fetchMock.mockResolvedValueOnce({ items: [offered('r1')] }).mockRejectedValueOnce({ data: { data: { code } } });
    const wrapper = mount(QuickReplyPicker, { props: { target } });
    await flushPromises();
    await wrapper.get('[role="option"]').trigger('click');
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).toBe(words);
    expect(wrapper.emitted('insert')).toBeUndefined();
  });

  it('says why the list could not be read', async () => {
    fetchMock.mockRejectedValueOnce({ data: { data: { code: 'CANNED_RESPONSE_TARGET_NOT_FOUND' } } });
    const wrapper = mount(QuickReplyPicker, { props: { target } });
    await flushPromises();
    expect(wrapper.get('[role="alert"]').text()).not.toBe('');
    expect(wrapper.findAll('[role="option"]')).toHaveLength(0);
  });
});
