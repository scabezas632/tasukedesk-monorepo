// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { SystemContext } from '@tasuke/sdk';
import TicketSystemContext from '../TicketSystemContext.vue';
import es from '../../../../i18n/locales/es.json';

const copy = es.tickets.detail.systemContext;
const full: SystemContext = {
  sourcePage: { url: 'https://app.example.com/obras/42/planos', title: 'Planos · Obra 42' },
  browser: 'Chrome 131',
  os: 'Windows',
  viewport: { width: 1280, height: 720 },
  language: 'es-CL',
  widgetVersion: '0.12.0',
};
const context = (overrides: Partial<SystemContext> = {}) => mount(TicketSystemContext, { props: { context: { ...full, ...overrides } } });
const rows = (wrapper: ReturnType<typeof context>) => wrapper.findAll('dt').map((term) => [term.text(), term.element.nextElementSibling?.textContent?.trim()]);

// ADR-0118 §8, §10: what the widget knew when the ticket opened, read-only, for agents.
describe('the system context of a ticket', () => {
  it('is headed «Contexto» and says it is for agents only and is not edited', () => {
    const wrapper = context();
    expect(wrapper.get('h3').text()).toBe(copy.title);
    expect(wrapper.text()).toContain(copy.note);
  });

  it('shows the page the ticket was created from by its title and as a link without the scheme, opened apart', () => {
    const link = context().get('[data-part="source-page"] a');
    expect(link.attributes('href')).toBe('https://app.example.com/obras/42/planos');
    expect(link.attributes('target')).toBe('_blank');
    expect(link.attributes('rel')).toBe('noopener noreferrer');
    expect(link.text()).toBe('app.example.com/obras/42/planos');
    expect(context().get('[data-part="source-title"]').text()).toBe('Planos · Obra 42');
    expect(context().text()).toContain(copy.sourceHint);
  });

  it('shows the page without a title when it had none', () => {
    const wrapper = context({ sourcePage: { url: 'http://localhost:3000/', title: null } });
    expect(wrapper.find('[data-part="source-title"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="source-page"] a').text()).toBe('localhost:3000/');
  });

  it('never makes a link of an address that is not http or https', () => {
    const wrapper = context({ sourcePage: { url: 'javascript:alert(1)', title: null } });
    expect(wrapper.find('[data-part="source-page"] a').exists()).toBe(false);
    expect(wrapper.get('[data-part="source-page"]').text()).toContain('javascript:alert(1)');
  });

  it('lists the browser and system, the window, the language and the widget version', () => {
    expect(rows(context())).toEqual([
      [copy.browser, 'Chrome 131 · Windows'],
      [copy.viewport, '1280 × 720'],
      [copy.language, 'es-CL'],
      [copy.widgetVersion, '0.12.0'],
    ]);
  });

  it('leaves out each fact it does not have', () => {
    const wrapper = context({ browser: null, viewport: null, widgetVersion: null, sourcePage: null });
    expect(rows(wrapper)).toEqual([
      [copy.browser, 'Windows'],
      [copy.language, 'es-CL'],
    ]);
    expect(wrapper.find('[data-part="source-page"]').exists()).toBe(false);
  });

  it('renders nothing for a ticket without context, or with an empty one', () => {
    for (const value of [null, undefined, { sourcePage: null, browser: null, os: null, viewport: null, language: null, widgetVersion: null }]) {
      const wrapper = mount(TicketSystemContext, { props: { context: value } });
      expect(wrapper.find('[data-part="system-context"]').exists()).toBe(false);
    }
  });
});

// ADR-0118 §8, §10: the product's context values, read-only, each with how it arrived.
describe('the product context of a ticket', () => {
  const values = [
    { fieldId: 'c1', key: 'plan', label: 'Plan', text: 'Pro', trust: 'TOKEN' as const },
    { fieldId: 'c2', key: 'appVersion', label: 'Versión de la app', text: '4.2.1', trust: 'PAGE' as const },
  ];

  it('shows each value by its field with «Firmado por el producto» or «Informado por la página», with no way to edit it', () => {
    const wrapper = mount(TicketSystemContext, { props: { context: full, productValues: values } });
    const items = wrapper.findAll('[data-part="product-context-value"]');
    expect(items.map((item) => item.attributes('data-key'))).toEqual(['plan', 'appVersion']);
    expect(items[0]!.text()).toContain('Pro');
    expect(items[0]!.get('[data-part="context-trust"]').text()).toBe(copy.trust.TOKEN);
    expect(items[1]!.get('[data-part="context-trust"]').text()).toBe(copy.trust.PAGE);
    expect(wrapper.find('input, select, button').exists()).toBe(false);
    wrapper.unmount();
  });

  it('shows the section for product values alone, on a ticket without system context', () => {
    const wrapper = mount(TicketSystemContext, { props: { context: null, productValues: values } });
    expect(wrapper.get('h3').text()).toBe(copy.title);
    expect(wrapper.find('[data-part="source-page"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
