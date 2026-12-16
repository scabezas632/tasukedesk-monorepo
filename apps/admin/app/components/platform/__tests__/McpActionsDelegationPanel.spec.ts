// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import McpActionsDelegationPanel from '../McpActionsDelegationPanel.vue';

afterEach(() => {
  document.body.innerHTML = '';
});

/** ADR-0153 §5: whether a PRODUCT_ADMIN may turn replying on in their own products, apart from the delegation of the content. */
describe('the delegation of the MCP actions', () => {
  it('shows its own title and toggle, off by default', () => {
    const wrapper = mount(McpActionsDelegationPanel, { props: { delegation: { productAdminsMayConfigure: false, updatedAt: null }, busy: false } });
    expect(wrapper.get('h2').text()).toBe('Acciones desde asistentes de IA en los productos');
    expect(wrapper.text()).toContain('Permitir que los administradores de producto las activen en sus productos');
    expect(wrapper.get('[data-part="mcp-actions-delegation-switch"] button[role="switch"]').attributes('aria-checked')).toBe('false');
    wrapper.unmount();
  });

  it('emits the new flag when toggled, and nothing while busy', async () => {
    const wrapper = mount(McpActionsDelegationPanel, { props: { delegation: { productAdminsMayConfigure: false, updatedAt: null }, busy: false } });
    await wrapper.get('[data-part="mcp-actions-delegation-switch"] button[role="switch"]').trigger('click');
    expect(wrapper.emitted('change')).toEqual([[true]]);
    await wrapper.setProps({ busy: true });
    await wrapper.get('[data-part="mcp-actions-delegation-switch"] button[role="switch"]').trigger('click');
    expect(wrapper.emitted('change')).toHaveLength(1);
    wrapper.unmount();
  });
});
