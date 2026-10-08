// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import TicketMessages from '../TicketMessages.vue';
import { lookup, ticket } from './fixtures';

const make = (props: Record<string, unknown> = {}) => mount(TicketMessages, { props: { messages: ticket().messages, contactName: 'Jane Customer', lookup, canSplit: true, ...props } });

describe('the conversation', () => {
  it('keeps the order of the messages and names their authors, by name', () => {
    const wrapper = make();
    const articles = wrapper.findAll('article');
    expect(articles).toHaveLength(3);
    expect(articles.map((a) => a.find('[data-part="author"]').text())).toEqual(['Jane Customer', 'Ada Agent', 'Bruno Baja']);
  });

  it('draws an internal note with its own surface, the label and the words that say it does not reach the customer', () => {
    const note = make().findAll('article')[1]!;
    expect(note.classes()).toContain('note');
    expect(note.get('[data-part="notice"]').text()).toBe('No sale al cliente');
    expect(note.get('[data-part="label"]').text()).toBe('Nota interna');
  });

  it('labels what the customer wrote and what the help desk answered, each as public', () => {
    const [customer, , reply] = make().findAll('article');
    expect(customer!.classes()).toContain('message--customer');
    expect(customer!.get('[data-part="label"]').text()).toBe('Mensaje del cliente');
    expect(customer!.get('[data-part="visibility"]').text()).toBe('Público');
    expect(reply!.classes()).toContain('message--reply');
    expect(reply!.get('[data-part="label"]').text()).toBe('Respuesta al cliente');
    expect(reply!.get('[data-part="visibility"]').text()).toBe('Público');
  });

  it('never gives a public message the surface or the notice of a note, nor a note the label of a public one', () => {
    const [customer, note, reply] = make().findAll('article');
    expect(customer!.find('[data-part="notice"]').exists()).toBe(false);
    expect(reply!.find('[data-part="notice"]').exists()).toBe(false);
    expect(customer!.classes()).not.toContain('note');
    expect(note!.find('[data-part="visibility"]').exists()).toBe(false);
  });

  it('shows the body as text, never as markup', () => {
    const wrapper = make({ messages: [{ ...ticket().messages[0]!, body: '<img src=x onerror=alert(1)>' }] });
    expect(wrapper.find('img').exists()).toBe(false);
    expect(wrapper.text()).toContain('<img src=x onerror=alert(1)>');
  });

  it('shows a dash for an author the directory does not know, never the id', () => {
    const wrapper = make({ messages: [{ ...ticket().messages[2]!, author: { type: 'AGENT', id: 'ghost-agent' } }] });
    expect(wrapper.get('[data-part="author"]').text()).toBe('—');
    expect(wrapper.text()).not.toContain('ghost-agent');
  });
});

describe('splitting a message into a new ticket', () => {
  it('is offered on what the customer wrote, and only there', () => {
    const buttons = make().findAll('[data-part="split"]');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]!.element.closest('article')?.classList.contains('message--customer')).toBe(true);
  });

  it('asks which message when pressed', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="split"]').trigger('click');
    expect(wrapper.emitted('split')).toEqual([['m1']]);
  });

  it('is not offered when the agent cannot split', () => {
    expect(make({ canSplit: false }).find('[data-part="split"]').exists()).toBe(false);
  });
});
