// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import RelateTicketDialog from '../RelateTicketDialog.vue';

const candidates = [
  { id: 'tk2', number: 'IBU-2', subject: 'Caída del portal', statusCategory: 'OPEN' as const, statusName: 'En progreso' },
  { id: 'tk3', number: 'IBU-3', subject: null, statusCategory: 'SOLVED' as const, statusName: 'Resuelto' },
];
const make = (props: Record<string, unknown> = {}) => mount(RelateTicketDialog, { props: { open: true, status: 'ready', candidates, busy: false, ...props }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});

describe('relating the ticket with another one (ADR-0076 §1, §8)', () => {
  it('explains that only direct relations count and recommends one main ticket to reply from', () => {
    const wrapper = make();
    expect(wrapper.get('[data-part="relate-guidance"]').text()).toBe(es.tickets.related.relate.guidance);
    wrapper.unmount();
  });

  it('lists each ticket it can relate by number, subject and status, and relates the one chosen', async () => {
    const wrapper = make();
    const options = wrapper.findAll('[data-part="relate-candidate"]');
    expect(options.map((option) => option.text())).toEqual([expect.stringContaining('IBU-2'), expect.stringContaining('IBU-3')]);
    expect(options[0]?.text()).toContain('Caída del portal');
    expect(options[1]?.text()).toContain('Resuelto');
    expect(wrapper.get('[data-part="submit"]').attributes('disabled')).toBeDefined();
    await wrapper.get('input[value="tk3"]').setValue(true);
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['tk3']]);
    wrapper.unmount();
  });

  it('asks the parent to look a ticket up by its number', async () => {
    const wrapper = make();
    await wrapper.get('[data-part="relate-number"] input').setValue('ibu-42');
    await wrapper.get('[data-part="relate-find"]').trigger('click');
    expect(wrapper.emitted('search')).toEqual([['ibu-42']]);
    wrapper.unmount();
  });

  it('says when no ticket can be related, and while it reads them', () => {
    const empty = make({ candidates: [] });
    expect(empty.get('[data-part="no-candidates"]').text()).toBe(es.tickets.related.relate.none);
    empty.unmount();
    const loading = make({ status: 'loading' });
    expect(loading.text()).toContain(es.tickets.related.relate.loading);
    loading.unmount();
  });

  it('says in words why the API refused, with the choice kept', async () => {
    const wrapper = make();
    await wrapper.get('input[value="tk2"]').setValue(true);
    await wrapper.setProps({ errorKey: 'tickets.related.notRelatable.OTHER_PRODUCT' });
    expect(wrapper.get('[data-part="relate-error"]').text()).toBe(es.tickets.related.notRelatable.OTHER_PRODUCT);
    expect((wrapper.get('input[value="tk2"]').element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
  });
});
