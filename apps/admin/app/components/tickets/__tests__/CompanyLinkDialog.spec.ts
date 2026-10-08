// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { Company } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import CompanyLinkDialog from '../CompanyLinkDialog.vue';

const companies: Company[] = [
  { id: 'c2', name: 'Globex', domains: [] },
  { id: 'c1', name: 'Acme', domains: ['acme.test'] },
];
const make = (props: Record<string, unknown> = {}) =>
  mount(CompanyLinkDialog, { props: { open: true, contactName: 'Jane Customer', currentCompanyId: null, companies, busy: false, ...props }, attachTo: document.body });
const select = (wrapper: ReturnType<typeof make>) => wrapper.get('select');

describe('linking a customer to a company', () => {
  it('names the customer, offers "no company" first and then the companies by name', () => {
    const wrapper = make();
    expect(wrapper.get('dialog').text()).toContain('Jane Customer');
    expect(wrapper.findAll('option').map((o) => o.text())).toEqual([es.tickets.company.none, 'Acme', 'Globex']);
    wrapper.unmount();
  });

  it('starts on the company the customer has now', () => {
    const wrapper = make({ currentCompanyId: 'c2' });
    expect((select(wrapper).element as HTMLSelectElement).value).toBe('c2');
    wrapper.unmount();
  });

  it('asks to link the chosen company', async () => {
    const wrapper = make();
    await select(wrapper).setValue('c1');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([['c1', false]]);
    wrapper.unmount();
  });

  it('asks to take the customer out of the company with null', async () => {
    const wrapper = make({ currentCompanyId: 'c1' });
    await select(wrapper).setValue('');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([[null, false]]);
    wrapper.unmount();
  });

  it('sends nothing when nothing changed, and just closes', async () => {
    const wrapper = make({ currentCompanyId: 'c1' });
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toBeUndefined();
    expect(wrapper.emitted('close')).toHaveLength(1);
    wrapper.unmount();
  });

  it('says in words why the API refused and keeps the choice', async () => {
    const wrapper = make({ error: 'CONTACT_ADMINISTRATION_NOT_ALLOWED' });
    await select(wrapper).setValue('c2');
    expect(wrapper.get('[data-part="error"]').text()).toBe(es.errors.CONTACT_ADMINISTRATION_NOT_ALLOWED);
    expect((select(wrapper).element as HTMLSelectElement).value).toBe('c2');
    wrapper.unmount();
  });

  it('starts again from the current company each time it is opened', async () => {
    const wrapper = make({ currentCompanyId: 'c1' });
    await select(wrapper).setValue('c2');
    await wrapper.setProps({ open: false });
    await wrapper.setProps({ open: true });
    expect((select(wrapper).element as HTMLSelectElement).value).toBe('c1');
    wrapper.unmount();
  });

  // ADR-0041: the other open tickets of the customer follow the link only when the admin says so.
  describe('the other open tickets of the customer', () => {
    const box = (wrapper: ReturnType<typeof make>) => wrapper.find('input[type="checkbox"]');
    const note = (wrapper: ReturnType<typeof make>) => wrapper.find('[data-part="other-open"]');

    it('asks nothing when the customer has no other open ticket, or the count is not known yet', async () => {
      for (const otherOpenCount of [0, undefined]) {
        const wrapper = make({ otherOpenCount });
        await select(wrapper).setValue('c1');
        expect(box(wrapper).exists()).toBe(false);
        expect(note(wrapper).exists()).toBe(false);
        wrapper.unmount();
      }
    });

    it('says how many there are and offers an UNCHECKED confirmation naming the company chosen', async () => {
      const wrapper = make({ otherOpenCount: 3 });
      await select(wrapper).setValue('c1');
      expect(note(wrapper).text()).toBe('Jane Customer tiene 3 tickets abiertos más.');
      expect(box(wrapper).exists()).toBe(true);
      expect((box(wrapper).element as HTMLInputElement).checked).toBe(false);
      expect(wrapper.get('.check label').text()).toBe('Vincular también esos tickets a Acme');
      await select(wrapper).setValue('c2');
      expect(wrapper.get('.check label').text()).toBe('Vincular también esos tickets a Globex');
      wrapper.unmount();
    });

    it('speaks in the singular for one', async () => {
      const wrapper = make({ otherOpenCount: 1 });
      await select(wrapper).setValue('c1');
      expect(note(wrapper).text()).toBe('Jane Customer tiene 1 ticket abierto más.');
      expect(wrapper.get('.check label').text()).toBe('Vincular también ese ticket a Acme');
      wrapper.unmount();
    });

    it('links only this ticket unless the box is ticked', async () => {
      const wrapper = make({ otherOpenCount: 3 });
      await select(wrapper).setValue('c1');
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('submit')).toEqual([['c1', false]]);
      await box(wrapper).setValue(true);
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('submit')?.[1]).toEqual(['c1', true]);
      wrapper.unmount();
    });

    it('does not carry a ticked box over to unlinking, and says only this ticket changes', async () => {
      const wrapper = make({ otherOpenCount: 3, currentCompanyId: 'c1' });
      await select(wrapper).setValue('c2');
      await box(wrapper).setValue(true);
      await select(wrapper).setValue('');
      expect(box(wrapper).exists()).toBe(false);
      expect(note(wrapper).text()).toContain(es.tickets.company.unlinkOnlyThis);
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('submit')).toEqual([[null, false]]);
      wrapper.unmount();
    });

    it('starts unticked each time it is opened', async () => {
      const wrapper = make({ otherOpenCount: 3 });
      await select(wrapper).setValue('c1');
      await box(wrapper).setValue(true);
      await wrapper.setProps({ open: false });
      await wrapper.setProps({ open: true });
      await select(wrapper).setValue('c1');
      expect((box(wrapper).element as HTMLInputElement).checked).toBe(false);
      wrapper.unmount();
    });

    it('says it could not check, offers no box, and still lets the admin link this ticket', async () => {
      const wrapper = make({ otherOpenCountFailed: true });
      await select(wrapper).setValue('c1');
      expect(wrapper.get('[data-part="other-open-failed"]').text()).toBe(es.tickets.company.countFailed);
      expect(box(wrapper).exists()).toBe(false);
      await wrapper.get('form').trigger('submit');
      expect(wrapper.emitted('submit')).toEqual([['c1', false]]);
      wrapper.unmount();
    });
  });
});
