// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, describe, expect, it } from 'vitest';
import AiAssistantPanel from '../AiAssistantPanel.vue';

type Standing = { client: 'slackbot'; enabled: boolean; available: boolean; unavailableReason: 'SLACK_NOT_CONNECTED' | 'SLACK_SIGNING_SECRET_MISSING' | null };
const slackbot = (enabled: boolean, available: boolean): Standing => ({ client: 'slackbot', enabled, available, unavailableReason: available ? null : 'SLACK_NOT_CONNECTED' });
const make = (standing: Standing, props: Record<string, unknown> = {}) =>
  mount(AiAssistantPanel, { props: { standing, busy: false, selfHosted: true, updatedAt: null, ...props }, attachTo: document.body });
const box = (wrapper: ReturnType<typeof make>) => wrapper.get<HTMLInputElement>('[data-part="assistant-allow"] input[type="checkbox"]');

afterEach(() => {
  document.body.innerHTML = '';
});

/** ADR-0103 §6, ADR-0077 §9: one AI assistant's page: enabled after its third-party notice, disabled after a confirmation, unavailable without Slack. */
describe('the page of an AI assistant', () => {
  it('enables only after the fixed notice that its provider is a third party is accepted', async () => {
    const wrapper = make(slackbot(false, true));
    expect(box(wrapper).element.checked).toBe(false);
    expect(wrapper.find('[data-part="assistant-third-party"]').exists()).toBe(false);

    await box(wrapper).setValue(true);

    const notice = wrapper.get('[data-part="assistant-third-party"]');
    expect(notice.text()).toContain('Slackbot es una IA de Slack, un tercero');
    expect(notice.text()).toContain('Las respuestas las procesa la IA de Slack, un tercero, y no la IA local de Tasuke Desk.');
    expect(notice.text()).toContain('nunca el texto escrito por personas, el contenido interno, el correo ni el teléfono de los clientes');
    expect(wrapper.emitted('enable')).toBeUndefined();

    await wrapper.get('[data-part="assistant-accept"]').trigger('click');
    expect(wrapper.emitted('enable')).toHaveLength(1);
    wrapper.unmount();
  });

  it('closes the notice on «Cancelar» without enabling anything', async () => {
    const wrapper = make(slackbot(false, true));
    await box(wrapper).setValue(true);

    await wrapper.get('[data-part="assistant-accept-cancel"]').trigger('click');

    expect(wrapper.find('[data-part="assistant-third-party"]').exists()).toBe(false);
    expect(box(wrapper).element.checked).toBe(false);
    expect(wrapper.emitted('enable')).toBeUndefined();
    wrapper.unmount();
  });

  it('asks before disabling, in a dialog that says what happens, and keeps the box checked until then', async () => {
    const wrapper = make(slackbot(true, true));

    await box(wrapper).setValue(false);
    await flushPromises();

    expect(box(wrapper).element.checked).toBe(true);
    const dialog = wrapper.get('dialog');
    expect(dialog.attributes('open')).toBeDefined();
    expect(dialog.text()).toContain('¿Deshabilitar Slackbot?');
    expect(dialog.get('[data-part="assistant-disable-text"]').text()).toContain('deja de consultar Tasuke Desk desde su siguiente llamada');
    expect(wrapper.emitted('disable')).toBeUndefined();

    await wrapper.get('[data-part="assistant-disable-confirm"]').trigger('click');
    expect(wrapper.get('[data-part="assistant-disable-confirm"]').text()).toBe('Deshabilitar y revocar');
    expect(wrapper.emitted('disable')).toHaveLength(1);
    wrapper.unmount();
  });

  it('cancels the dialog without disabling', async () => {
    const wrapper = make(slackbot(true, true));
    await box(wrapper).setValue(false);

    await wrapper.get('[data-part="assistant-disable-cancel"]').trigger('click');
    await flushPromises();

    expect(wrapper.get('dialog').attributes('open')).toBeUndefined();
    expect(wrapper.emitted('disable')).toBeUndefined();
    wrapper.unmount();
  });

  it('closes the notice and the dialog once the organization has the new state', async () => {
    const wrapper = make(slackbot(false, true));
    await box(wrapper).setValue(true);

    await wrapper.setProps({ standing: slackbot(true, true) });

    expect(wrapper.find('[data-part="assistant-third-party"]').exists()).toBe(false);
    expect(box(wrapper).element.checked).toBe(true);

    await box(wrapper).setValue(false);
    expect(wrapper.get('dialog').attributes('open')).toBeDefined();

    await wrapper.setProps({ standing: slackbot(false, true) });

    expect(wrapper.get('dialog').attributes('open')).toBeUndefined();
    expect(box(wrapper).element.checked).toBe(false);
    wrapper.unmount();
  });

  it('cannot be enabled without Slack: the box is disabled and the way to connect Slack is offered', () => {
    const wrapper = make(slackbot(false, false));

    expect(box(wrapper).element.disabled).toBe(true);
    const missing = wrapper.get('[data-part="assistant-slack-missing"]');
    expect(missing.text()).toContain('Conecta Slack primero.');
    expect(wrapper.get('[data-part="assistant-connect-slack"]').attributes('href')).toBe('/platform/installation/slack');
    wrapper.unmount();
  });

  it('cannot be enabled without the signing secret of the Slack app: says so and links to «Instalación › Slack» (ADR-0077 §5)', () => {
    const wrapper = make({ ...slackbot(false, false), unavailableReason: 'SLACK_SIGNING_SECRET_MISSING' });

    expect(box(wrapper).element.disabled).toBe(true);
    expect(wrapper.get('[data-part="assistant-reason"]').text()).toBe('Guarda el signing secret de Slack primero');
    const missing = wrapper.get('[data-part="assistant-signing-secret-missing"]');
    expect(missing.text()).toContain('Guarda el signing secret de Slack primero.');
    expect(wrapper.find('[data-part="assistant-slack-missing"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="assistant-save-signing-secret"]').attributes('href')).toBe('/platform/installation/slack');
    wrapper.unmount();
  });

  it('stays enabled when the signing secret is gone, says so, and can still be disabled', () => {
    const wrapper = make({ ...slackbot(true, false), unavailableReason: 'SLACK_SIGNING_SECRET_MISSING' });

    expect(wrapper.get('[data-part="state-word"]').text()).toBe('Habilitado · Falta el signing secret');
    expect(wrapper.get('[data-part="assistant-signing-secret-gone"]').text()).toContain('Falta el signing secret de Slack.');
    expect(wrapper.find('[data-part="assistant-slack-disconnected"]').exists()).toBe(false);
    expect(box(wrapper).element.disabled).toBe(false);
    wrapper.unmount();
  });

  it('says, in the hosted version, that Slack cannot be connected there, and offers no link', () => {
    const wrapper = make(slackbot(false, false), { selfHosted: false });

    expect(wrapper.get('[data-part="assistant-slack-missing"]').text()).toContain('esta versión todavía no conecta Slack');
    expect(wrapper.find('[data-part="assistant-connect-slack"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('stays enabled when Slack is gone, says so, and can still be disabled', async () => {
    const wrapper = make(slackbot(true, false));

    expect(wrapper.get('[data-part="state-word"]').text()).toBe('Habilitado · Slack desconectado');
    expect(wrapper.get('[data-part="assistant-slack-disconnected"]').text()).toContain('Slack está desconectado.');
    expect(box(wrapper).element.disabled).toBe(false);
    await box(wrapper).setValue(false);
    expect(wrapper.get('dialog').attributes('open')).toBeDefined();
    wrapper.unmount();
  });

  it('holds the box and the buttons while a change is on its way', async () => {
    const wrapper = make(slackbot(false, true));
    await box(wrapper).setValue(true);

    await wrapper.setProps({ busy: true });

    expect(box(wrapper).element.disabled).toBe(true);
    expect(wrapper.get('[data-part="assistant-accept"]').attributes('aria-busy')).toBe('true');
    wrapper.unmount();
  });

  it('says when the list last changed', () => {
    const wrapper = make(slackbot(true, true), { updatedAt: '2026-11-07T10:00:00.000Z' });

    expect(wrapper.get('[data-part="assistant-updated"]').text()).toContain('Último cambio:');
    wrapper.unmount();
  });

  it('names, in the enable notice, the products that already have ticket content turned on (ADR-0104 §8)', async () => {
    const wrapper = make(slackbot(false, true), { productsWithContent: ['iBuilder', 'Finanzas'] });
    await box(wrapper).setValue(true);

    expect(wrapper.get('[data-part="assistant-products-with-content"]').text()).toContain('iBuilder y Finanzas');
    wrapper.unmount();
  });

  it('names no product when none has ticket content turned on', async () => {
    const wrapper = make(slackbot(false, true), { productsWithContent: [] });
    await box(wrapper).setValue(true);

    expect(wrapper.find('[data-part="assistant-products-with-content"]').exists()).toBe(false);
    wrapper.unmount();
  });
});
