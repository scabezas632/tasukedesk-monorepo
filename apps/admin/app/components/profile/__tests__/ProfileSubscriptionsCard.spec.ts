// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { MySubscription } from '@tasuke/sdk';
import { describe, expect, it, vi } from 'vitest';
import ProfileSubscriptionsCard from '../ProfileSubscriptionsCard.vue';

const COMPANY = '8c7f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a09';
const CONTACT = '3b9f6c1e-6a1b-4a3c-9f0e-1c2d3e4f5a77';
const company: MySubscription = { target: 'COMPANY', targetId: COMPANY, name: 'Acme Ltda.', companyName: null, createdAt: '2026-12-03T10:00:00.000Z' };
const contact: MySubscription = { target: 'CONTACT', targetId: CONTACT, name: 'Jane Customer', companyName: 'Acme Ltda.', createdAt: '2026-11-20T10:00:00.000Z' };
const NuxtLink = { props: ['to'], template: '<a :href="to"><slot /></a>' };

const make = (props: { items?: MySubscription[] | undefined; failed?: boolean; remove?: (item: MySubscription) => Promise<{ ok: true } | { ok: false; code: string }> } = {}) =>
  mount(ProfileSubscriptionsCard, { props: { items: [company, contact], failed: false, remove: () => Promise.resolve({ ok: true }), ...props }, global: { stubs: { NuxtLink } } });

/** ADR-0140 §1: «Mis suscripciones», the list of what the agent follows and the removal of each one. */
describe('the subscriptions card', () => {
  it('says its title and its purpose', () => {
    const wrapper = make();
    expect(wrapper.get('h2').text()).toBe('Mis suscripciones');
    expect(wrapper.text()).toContain('Te avisamos cuando se abre un ticket de lo que sigues o se le vincula uno, en los productos en los que tienes un rol.');
  });

  it('lists each one with its name linking to its page, and what it is since when', () => {
    const rows = make().findAll('[data-part="subscription"]');
    expect(rows).toHaveLength(2);
    expect(rows[0]?.get('a').text()).toBe('Acme Ltda.');
    expect(rows[0]?.get('a').attributes('href')).toBe(`/companies/${COMPANY}`);
    expect(rows[0]?.text()).toContain('Empresa · desde el');
    expect(rows[0]?.text()).toContain('2026');
    expect(rows[1]?.get('a').attributes('href')).toBe(`/contacts/${CONTACT}`);
    expect(rows[1]?.text()).toContain('Contacto de Acme Ltda. · desde el');
  });

  it('says «Contacto» alone for a contact without a company', () => {
    const rows = make({ items: [{ ...contact, companyName: null }] }).findAll('[data-part="subscription"]');
    expect(rows[0]?.text()).toContain('Contacto · desde el');
    expect(rows[0]?.text()).not.toContain('Contacto de');
  });

  it('says a target the agent can no longer read, with no link, and still lets them remove it', async () => {
    const remove = vi.fn(() => Promise.resolve({ ok: true as const }));
    const wrapper = make({ items: [{ ...company, name: null }], remove });
    const row = wrapper.get('[data-part="subscription"]');
    expect(row.text()).toContain('Ya no puedes ver esta ficha');
    expect(row.find('a').exists()).toBe(false);
    await row.get('button').trigger('click');
    expect(remove).toHaveBeenCalledWith({ ...company, name: null });
  });

  it('removes one with «Dejar de seguir»', async () => {
    const remove = vi.fn(() => Promise.resolve({ ok: true as const }));
    const wrapper = make({ remove });
    const button = wrapper.findAll('[data-part="subscription"]')[1]?.get('button');
    expect(button?.text()).toBe('Dejar de seguir');
    await button?.trigger('click');
    expect(remove).toHaveBeenCalledWith(contact);
  });

  it('says a removal that was refused, and lets the agent try again', async () => {
    const remove = vi.fn(() => Promise.resolve({ ok: false as const, code: 'API_UNREACHABLE' }));
    const wrapper = make({ remove });
    await wrapper.get('[data-part="subscription"] button').trigger('click');
    await flushPromises();
    expect(wrapper.get('[data-part="subscription-refused"]').text()).toContain('No pudimos dejar de seguir. Inténtalo de nuevo.');
    expect(wrapper.get('[data-part="subscription"] button').attributes('disabled')).toBeUndefined();
  });

  it('says it has none, and where to follow', () => {
    const wrapper = make({ items: [] });
    expect(wrapper.get('[data-part="subscriptions-empty"]').text()).toBe('Todavía no sigues ningún contacto ni empresa. Síguelos desde su ficha.');
    expect(wrapper.find('[data-part="subscription"]').exists()).toBe(false);
  });

  it('says the list could not be loaded, with a retry', async () => {
    const wrapper = make({ items: undefined, failed: true });
    expect(wrapper.get('[data-part="subscriptions-failed"]').text()).toContain('No pudimos cargar lo que sigues.');
    await wrapper.get('[data-part="subscriptions-failed"] button').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
  });
});
