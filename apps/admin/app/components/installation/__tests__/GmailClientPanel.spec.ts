// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { GmailClient } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import es from '../../../../i18n/locales/es.json';
import GmailClientPanel from '../GmailClientPanel.vue';

const REDIRECT = 'https://desk.example.com/mailboxes/callback';
const client = (overrides: Partial<GmailClient> = {}): GmailClient => ({ source: 'NONE', clientId: null, redirectUri: REDIRECT, editable: true, connectedMailboxes: 0, ...overrides });
const make = (value: GmailClient) => mount(GmailClientPanel, { props: { client: value }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});

async function fill(wrapper: ReturnType<typeof make>, clientId: string, secret: string): Promise<void> {
  await wrapper.get('[data-part="client-id"] input').setValue(clientId);
  await wrapper.get('[data-part="client-secret"] input').setValue(secret);
  await wrapper.get('form').trigger('submit');
  await flushPromises();
}

describe('the Gmail OAuth client on the «Instalación» page (ADR-0052 §5)', () => {
  it('saves a first client at once, its secret in a password field, with the redirect URI to authorize', async () => {
    const wrapper = make(client());
    expect(wrapper.get('[data-part="client-secret"] input').attributes('type')).toBe('password');
    expect((wrapper.get('[data-part="redirect"] input').element as HTMLInputElement).value).toBe(REDIRECT);

    await fill(wrapper, 'new.apps.googleusercontent.com', 'GOCSPX-secret');

    expect(wrapper.emitted('save')).toEqual([[{ clientId: 'new.apps.googleusercontent.com', clientSecret: 'GOCSPX-secret' }]]);
    wrapper.unmount();
  });

  it('warns before a new client id disconnects the connected mailboxes, and saves only once confirmed', async () => {
    const wrapper = make(client({ source: 'INSTALLATION', clientId: 'old', connectedMailboxes: 2 }));

    await fill(wrapper, 'new', 'secret');
    expect(wrapper.emitted('save')).toBeUndefined();
    const dialog = wrapper.get('dialog');
    expect(dialog.text()).toContain('2');

    await dialog.get('[data-part="confirm-client"]').trigger('click');
    expect(wrapper.emitted('save')).toEqual([[{ clientId: 'new', clientSecret: 'secret' }]]);
    await flushPromises();
    expect((wrapper.get('[data-part="client-secret"] input').element as HTMLInputElement).value).toBe('');
    wrapper.unmount();
  });

  it('asks nothing for a new secret of the same client: the mailboxes stay connected', async () => {
    const wrapper = make(client({ source: 'INSTALLATION', clientId: 'same', connectedMailboxes: 2 }));

    await fill(wrapper, 'same', 'rotated');

    expect(wrapper.emitted('save')).toEqual([[{ clientId: 'same', clientSecret: 'rotated' }]]);
    expect((wrapper.get('[data-part="client-secret"] input').element as HTMLInputElement).value).toBe(''); // never kept once sent
    wrapper.unmount();
  });

  it('is read-only when the environment provides the client, saying so and showing its id only', () => {
    const wrapper = make(client({ source: 'ENVIRONMENT', clientId: 'env-client', editable: false }));

    expect(wrapper.find('form').exists()).toBe(false);
    expect(wrapper.text()).toContain(es.installation.gmail.environment);
    expect(wrapper.get('[data-part="gmail-client-id"]').text()).toBe('env-client');
    wrapper.unmount();
  });
});
