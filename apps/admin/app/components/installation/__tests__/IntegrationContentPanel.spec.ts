// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { IntegrationContent } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import IntegrationContentPanel from '../IntegrationContentPanel.vue';

const make = (setting: IntegrationContent) => mount(IntegrationContentPanel, { props: { setting }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});

/** ADR-0070: «Mostrar el contenido de los mensajes en las integraciones» on the organization's Slack section (presentational: the page saves it). */
describe('the message content in integrations', () => {
  it('shows the setting off, and turns it on at once', async () => {
    const wrapper = make({ contentInIntegrations: false, updatedAt: null });
    const box = wrapper.get('[data-part="integration-content"] input[type="checkbox"]');
    expect((box.element as HTMLInputElement).checked).toBe(false);
    expect(wrapper.text()).toContain('Mostrar el contenido de los mensajes en las integraciones');
    expect(wrapper.text()).toContain('la pregunta y la respuesta de cada pedido de información');
    expect(wrapper.text()).toContain('se listan por nombre');
    // ADR-0118 §12: a shared custom field of type text also waits for this setting.
    expect(wrapper.text()).toContain('Un campo de texto aparece solo con esta opción encendida');

    await box.setValue(true);

    expect(wrapper.emitted('change')).toEqual([[true]]);
    wrapper.unmount();
  });

  it('warns, before turning it off, that what was already posted stays in Slack (§4), and turns it off only once confirmed', async () => {
    const wrapper = make({ contentInIntegrations: true, updatedAt: '2026-10-20T10:00:00.000Z' });
    await wrapper.get('[data-part="integration-content"] input[type="checkbox"]').setValue(false);
    await flushPromises();

    expect(wrapper.emitted('change')).toBeUndefined();
    expect(document.body.textContent).toContain('Lo que ya se publicó sigue en Slack');
    (document.body.querySelector('[data-part="confirm-content-off"]') as HTMLButtonElement).click();
    await flushPromises();

    expect(wrapper.emitted('change')).toEqual([[false]]);
    wrapper.unmount();
  });

  it('keeps it on when the warning is dismissed', async () => {
    const wrapper = make({ contentInIntegrations: true, updatedAt: '2026-10-20T10:00:00.000Z' });
    await wrapper.get('[data-part="integration-content"] input[type="checkbox"]').setValue(false);
    await flushPromises();
    (document.body.querySelector('[data-part="cancel-content-off"]') as HTMLButtonElement).click();
    await flushPromises();

    expect(wrapper.emitted('change')).toBeUndefined();
    expect((wrapper.get('[data-part="integration-content"] input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
  });
});
