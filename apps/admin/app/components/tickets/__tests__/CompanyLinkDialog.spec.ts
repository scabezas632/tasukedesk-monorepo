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
    expect(wrapper.emitted('submit')).toEqual([['c1']]);
    wrapper.unmount();
  });

  it('asks to take the customer out of the company with null', async () => {
    const wrapper = make({ currentCompanyId: 'c1' });
    await select(wrapper).setValue('');
    await wrapper.get('form').trigger('submit');
    expect(wrapper.emitted('submit')).toEqual([[null]]);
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
});
