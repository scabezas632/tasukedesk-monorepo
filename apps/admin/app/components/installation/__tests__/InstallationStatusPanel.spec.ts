// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { InstallationStatus } from '@tasuke/sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import InstallationStatusPanel from '../InstallationStatusPanel.vue';

const STATUS: InstallationStatus = {
  checkedAt: '2026-10-12T12:00:00.000Z',
  summary: 'fail',
  findings: [
    { check: 'mongodb', status: 'ok', code: 'MONGO_READY', title: 'MongoDB', text: 'MongoDB responde.', facts: {} },
    { check: 'sign-in', status: 'fail', code: 'PROVIDER_DISCOVERY_FAILED', title: 'Ingreso de agentes', text: 'No se pudo usar el descubrimiento.', cause: 'La causa.', fix: 'La solución.', facts: { redirectUris: ['https://desk.example.com/auth/oidc/callback'] } },
  ],
  publicUrl: 'https://desk.example.com',
  redirectUris: { signIn: 'https://desk.example.com/auth/oidc/callback', mailboxes: 'https://desk.example.com/mailboxes/callback' },
  gmailClient: { source: 'ENVIRONMENT', clientId: 'gmail-client.apps.googleusercontent.com' },
};
const writeText = vi.fn(() => Promise.resolve());
const make = (status: InstallationStatus = STATUS) => mount(InstallationStatusPanel, { props: { status }, attachTo: document.body });
afterEach(() => {
  writeText.mockClear();
  document.body.innerHTML = '';
});

describe('the «Instalación» page (ADR-0052 §5)', () => {
  it('says the outcome of every check in words, with the cause and the fix of a problem', () => {
    const wrapper = make();

    expect(wrapper.get('[data-part="summary"]').text()).toBe(es.installation.summary.fail);
    const checks = wrapper.findAll('[data-part="check"]');
    expect(checks.map((check) => [check.attributes('data-check'), check.get('[data-part="state"]').text()])).toEqual([
      ['mongodb', es.installation.status.ok],
      ['sign-in', es.installation.status.fail],
    ]);
    expect(checks[1]?.text()).toContain('La causa.');
    expect(checks[1]?.text()).toContain('La solución.');
    wrapper.unmount();
  });

  it('offers the return addresses to copy, exactly', async () => {
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    const wrapper = make();

    await wrapper.get('[data-part="address-mailboxes"] [data-part="copy"]').trigger('click');
    await flushPromises();

    expect(writeText).toHaveBeenCalledWith('https://desk.example.com/mailboxes/callback');
    expect(wrapper.get('[data-part="address-mailboxes"] [data-part="copied"]').text()).toBe(es.installation.copy.done);
    expect(wrapper.findAll('[data-part="address-sign-in"] input').map((input) => (input.element as HTMLInputElement).value)).toEqual(['https://desk.example.com/auth/oidc/callback']);
    wrapper.unmount();
  });

  it('says the Gmail client comes from the environment, by its id only, and warns that a new client means reconnecting', () => {
    const wrapper = make();
    const gmail = wrapper.get('[data-part="gmail"]');

    expect(gmail.text()).toContain('gmail-client.apps.googleusercontent.com');
    expect(gmail.text()).toContain(es.installation.gmail.environment);
    expect(gmail.text()).toContain(es.installation.gmail.reconnect);
    wrapper.unmount();
  });

  it('shows the Google Cloud steps when there is no Gmail client yet', () => {
    const wrapper = make({ ...STATUS, gmailClient: { source: 'NONE', clientId: null } });

    expect(wrapper.get('[data-part="gmail"]').text()).toContain(es.installation.gmail.none);
    expect(wrapper.get('[data-part="gmail-steps"]').text()).toContain(es.installation.gmail.steps.consent);
    wrapper.unmount();
  });
});
