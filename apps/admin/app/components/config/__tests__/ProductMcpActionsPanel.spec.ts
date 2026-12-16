// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';
import ProductMcpActionsPanel from '../ProductMcpActionsPanel.vue';

/** The catalog renders one card per product in the same page (one app), so the ids of two cards must never repeat. */
const Catalog = defineComponent({
  setup: () => () => ['iBuilder', 'Other'].map((productName) => h(ProductMcpActionsPanel, { productName, actions: { reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false, mayConfigure: true }, busy: false })),
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('the MCP actions card of a product', () => {
  it('emits the action and the new value of the switch that changed, and nothing for a disabled card', async () => {
    const actions = { reply: false, editTicket: false, internalNote: false, escalate: false, linearIssue: false, mayConfigure: true };
    const wrapper = mount(ProductMcpActionsPanel, { props: { productName: 'iBuilder', actions, busy: false }, attachTo: document.body });
    await wrapper.get('[data-part="product-mcp-reply"] button[role="switch"]').trigger('click');
    await wrapper.get('[data-part="product-mcp-escalate"] button[role="switch"]').trigger('click');
    expect(wrapper.emitted('change')).toEqual([['reply', true], ['escalate', true]]);
    await wrapper.setProps({ actions: { ...actions, mayConfigure: false } });
    await wrapper.get('[data-part="product-mcp-internal-note"] button[role="switch"]').trigger('click');
    expect(wrapper.emitted('change')).toHaveLength(2);
    wrapper.unmount();
  });

  it('labels each card by its own title, so cards of several products never share a DOM id', () => {
    const wrapper = mount(Catalog, { attachTo: document.body });
    const sections = wrapper.findAll('[data-part="product-mcp-actions"]');
    expect(sections).toHaveLength(2);
    const ids = sections.map((section) => {
      const id = section.attributes('aria-labelledby');
      expect(id).toBeTruthy();
      expect(document.querySelectorAll(`[id="${id}"]`)).toHaveLength(1);
      expect(section.get(`[id="${id}"]`).element.tagName).toBe('H2');
      return id;
    });
    expect(ids[0]).not.toBe(ids[1]);
    wrapper.unmount();
  });
});
