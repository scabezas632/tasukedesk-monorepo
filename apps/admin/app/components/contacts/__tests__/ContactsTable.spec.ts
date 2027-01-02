// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { Contact } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import ContactsTable from '../ContactsTable.vue';

const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const jane: Contact = { id: 'ct1', displayName: 'Jane Customer', email: 'jane@acme.test', companyId: 'c1', companyName: 'Acme' };
const tomas: Contact = { id: 'ct2', displayName: 'Tomás Pérez', companyId: null, companyName: null };
const make = (contacts: Contact[], props: Record<string, unknown> = {}) => mount(ContactsTable, { props: { contacts, ...props }, global: { stubs: { NuxtLink } } });
const row = (wrapper: ReturnType<typeof make>, id: string) => wrapper.get(`tbody tr[data-contact="${id}"]`);

describe('the table of contacts', () => {
  it('is a table with an accessible name and a header per column: the contact and the company, nothing else', () => {
    const wrapper = make([jane]);
    expect(wrapper.get('table').attributes('aria-label')).toBe(es.contacts.table);
    expect(wrapper.findAll('th').map((th) => th.text())).toEqual([es.contacts.columns.contact, es.contacts.columns.company]);
  });

  it('links each contact by name to its page', () => {
    const wrapper = make([jane, tomas]);
    expect(row(wrapper, 'ct1').get('[data-part="name"]').attributes('href')).toBe('/contacts/ct1');
    expect(row(wrapper, 'ct2').get('[data-part="name"]').text()).toBe('Tomás Pérez');
  });

  it('says that the data of a contact are frozen in the place of the name (ADR-0191 §5)', () => {
    const wrapper = make([{ id: 'ct3', displayName: 'Frozen data', companyId: null, companyName: null, frozenAt: '2026-10-08T07:00:00.000Z', contentWithheld: true }]);
    expect(row(wrapper, 'ct3').get('[data-part="name"]').text()).toBe('Datos congelados');
  });

  it('shows the e-mail under the name when the API gave it', () => {
    const wrapper = make([jane]);
    expect(row(wrapper, 'ct1').get('[data-part="email"]').text()).toBe('jane@acme.test');
  });

  // ADR-0057 §3: the e-mail is not in the answer for who may not see it. The row then has nothing where it would be: no dash, no "hidden", no empty element that hints at one.
  it('shows nothing where an e-mail would be when the contact came without one', () => {
    const wrapper = make([tomas]);
    expect(row(wrapper, 'ct2').find('[data-part="email"]').exists()).toBe(false);
    expect(row(wrapper, 'ct2').text()).not.toContain('@');
    expect(row(wrapper, 'ct2').text()).not.toContain(es.common.none);
  });

  it('links the company to its page, and says in words when the contact has none', () => {
    const wrapper = make([jane, tomas]);
    const company = row(wrapper, 'ct1').get('[data-part="company"]');
    expect(company.text()).toBe('Acme');
    expect(company.attributes('href')).toBe('/companies/c1');
    expect(row(wrapper, 'ct2').get('[data-part="no-company"]').text()).toBe(es.contacts.noCompany);
  });

  it('labels every cell with its column, for the stacked layout of a phone', () => {
    const wrapper = make([jane]);
    expect(row(wrapper, 'ct1').findAll('td').map((td) => td.attributes('data-label'))).toEqual([es.contacts.columns.contact, es.contacts.columns.company]);
  });

  // The page of a company lists its contacts: the company is the page itself, so its column goes, and the table takes the name the page gives it.
  it('leaves the company out on the page of a company, and takes the name the page gives it', () => {
    const wrapper = make([jane], { hideCompany: true, label: 'Contactos de la empresa' });
    expect(wrapper.get('table').attributes('aria-label')).toBe('Contactos de la empresa');
    expect(wrapper.findAll('th').map((th) => th.text())).toEqual([es.contacts.columns.contact]);
    expect(wrapper.find('[data-part="company"]').exists()).toBe(false);
    expect(row(wrapper, 'ct1').get('[data-part="email"]').text()).toBe('jane@acme.test');
  });
});
