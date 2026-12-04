// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ref, watch } from 'vue';
import type { Component, Ref } from 'vue';
import ConfigPage from '../../components/config/ConfigPage.vue';
import IntegrationContentPanel from '../../components/installation/IntegrationContentPanel.vue';
import SlackAppPanel from '../../components/installation/SlackAppPanel.vue';
import SlackDirectMessagesPanel from '../../components/installation/SlackDirectMessagesPanel.vue';
import { toasts } from '../../utils/toasts';
import GmailPage from '../platform/installation/gmail.vue';
import InstallationPage from '../platform/installation/index.vue';
import SlackPage from '../platform/installation/slack.vue';

/**
 * The «Instalación» pages outside Nuxt (ADR-0052 §5): the general one (the diagnosis), Slack and Gmail, each at its own address and reading only its own data; what each asks of
 * the BFF, and what it says when a read fails.
 */
const STATUS = {
  checkedAt: '2026-10-12T12:00:00.000Z',
  summary: 'ok',
  findings: [],
  publicUrl: 'https://desk.example.com',
  redirectUris: { signIn: null, mailboxes: null },
  gmailClient: { source: 'NONE', clientId: null },
};
let api: ReturnType<typeof vi.fn>;
let gmailFails: boolean;
let slackConnected: boolean;
let triageFails: boolean;
let slackFails: boolean;
const SLACK = { workspace: { teamId: 'T1', teamName: 'Acme', botUserId: 'U1' }, connectedAt: '2026-10-13T12:00:00.000Z', sealingAvailable: true, signingSecretSaved: false, manifest: 'display_information:' };
let signingSecretFails: string | undefined;
let directMessagesFails: boolean;
let directMessagesOn: boolean;

beforeEach(() => {
  gmailFails = false;
  slackConnected = false;
  triageFails = false;
  slackFails = false;
  signingSecretFails = undefined;
  directMessagesFails = false;
  directMessagesOn = false;
  toasts.value = [];
  api = vi.fn((url: string, options?: { method?: string }) => {
    if (url === '/api/installation/slack' && options?.method === 'DELETE') return Promise.resolve(undefined);
    if (url === '/api/installation/slack/signing-secret' && options?.method === 'PUT') {
      return signingSecretFails === undefined ? Promise.resolve(undefined) : Promise.reject(Object.assign(new Error('refused'), { data: { data: { code: signingSecretFails } } }));
    }
    if (url === '/api/installation/slack' && slackFails) return Promise.reject(Object.assign(new Error('bad gateway'), { data: { code: 'API_UNREACHABLE' } }));
    if (url === '/api/installation/slack') return Promise.resolve(slackConnected ? { ...SLACK, connected: true } : { ...SLACK, connected: false, workspace: null, connectedAt: null });
    if (url === '/api/slack/channels') return Promise.resolve({ connected: true, channels: [{ id: 'C0TRIAGE', name: 'triage', isPrivate: false, external: false }] });
    if (url === '/api/installation/slack/triage-channel') return triageFails ? Promise.reject(Object.assign(new Error('bad gateway'), { data: { code: 'SLACK_UNAVAILABLE' } })) : Promise.resolve({ channel: null });
    if (url === '/api/installation/integration-content' && options?.method === 'PUT') return Promise.resolve({ contentInIntegrations: true, updatedAt: '2026-10-20T10:00:00.000Z' });
    if (url === '/api/installation/integration-content') return Promise.resolve({ contentInIntegrations: false, updatedAt: null });
    if (url === '/api/installation/slack/direct-messages' && options?.method === 'PUT') {
      directMessagesOn = true;
      return Promise.resolve({ enabled: true, updatedAt: '2026-12-03T10:00:00.000Z' });
    }
    if (url === '/api/installation/slack/direct-messages') {
      return directMessagesFails ? Promise.reject(Object.assign(new Error('bad gateway'), { data: { code: 'API_UNREACHABLE' } })) : Promise.resolve(directMessagesOn ? { enabled: true, updatedAt: '2026-12-03T10:00:00.000Z' } : { enabled: false, updatedAt: null });
    }
    if (url === '/api/installation/status') return Promise.resolve(STATUS);
    if (url === '/api/installation/gmail-client') {
      return gmailFails ? Promise.reject(Object.assign(new Error('bad gateway'), { data: { code: 'API_UNREACHABLE' } })) : Promise.resolve({ source: 'NONE', clientId: null, redirectUri: null, editable: true, connectedMailboxes: 0 });
    }
    return Promise.reject(new Error(`unexpected ${url}`));
  });
  Object.assign(globalThis, {
    useApi: () => api,
    useHead: () => undefined,
    useWorkspace: () => ({
      me: { status: ref('success'), error: ref(undefined), refresh: vi.fn(() => Promise.resolve()) },
      agent: ref({ platformAdmin: true, memberships: [] }),
      selfHosted: ref(true),
      organizationPending: ref(false),
    }),
    useAsyncData: (_key: string, handler: () => Promise<unknown>, options: { watch?: unknown[] } = {}) => {
      const data = ref<unknown>(null);
      const error = ref<unknown>();
      const status = ref('pending');
      const refresh = async (): Promise<void> => {
        try {
          data.value = await handler();
          error.value = undefined;
        } catch (failure) {
          error.value = failure;
          data.value = null; // as Nuxt does: a failed read resets the data to its default
        }
        status.value = 'success';
      };
      void refresh();
      if (options.watch !== undefined) watch(options.watch as Ref[], () => void refresh());
      return { data, error, status, refresh };
    },
  });
});
afterEach(() => {
  document.body.innerHTML = '';
});

const mountPage = (page: Component = SlackPage) => mount(page, { attachTo: document.body, global: { stubs: { NuxtLink: { props: ['to'], template: '<a :href="to"><slot /></a>' } } } });
const asked = (): string[] => api.mock.calls.map(([url]) => url as string);

describe('the general «Instalación» page', () => {
  it('shows the diagnosis, the way to the first steps and the way to the Slack and Gmail pages, and reads neither of them', async () => {
    const wrapper = mountPage(InstallationPage);
    await flushPromises();

    expect(wrapper.find('[data-part="summary"]').exists()).toBe(true);
    expect(wrapper.findAll('[data-part="installation-pages"] a').map((link) => link.attributes('href'))).toEqual(['/platform/installation/slack', '/platform/installation/gmail']);
    expect(wrapper.find('a[href="/platform/first-steps"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="gmail"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="slack"]').exists()).toBe(false);
    expect(asked()).toEqual(['/api/installation/status']);
    wrapper.unmount();
  });
});

describe('the Gmail page of the installation', () => {
  it('shows the Gmail client section and reads only the client', async () => {
    const wrapper = mountPage(GmailPage);
    await flushPromises();

    expect(wrapper.find('[data-part="gmail"]').exists()).toBe(true);
    expect(wrapper.find('[data-part="summary"]').exists()).toBe(false);
    expect(asked()).toEqual(['/api/installation/gmail-client']);
    wrapper.unmount();
  });

  it('says so when the Gmail client cannot be read, with a way to try again, instead of leaving the section out silently', async () => {
    gmailFails = true;
    const wrapper = mountPage(GmailPage);
    await flushPromises();

    expect(wrapper.find('[data-part="gmail"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="gmail-error"]').exists()).toBe(true);

    gmailFails = false;
    await wrapper.get('[data-part="gmail-error"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="gmail"]').exists()).toBe(true);
    wrapper.unmount();
  });

});

describe('the Slack page of the installation', () => {
  it('reads only what Slack needs: the app and the message content setting, never the diagnosis nor the Gmail client', async () => {
    const wrapper = mountPage(SlackPage);
    await flushPromises();
    expect(wrapper.find('[data-part="slack"]').exists()).toBe(true);
    expect(asked()).not.toContain('/api/installation/status');
    expect(asked()).not.toContain('/api/installation/gmail-client');
    wrapper.unmount();
  });

  it('offers to connect Slack, and the triage channel only once it is connected (ADR-0054)', async () => {
    const disconnected = mountPage();
    await flushPromises();
    expect(disconnected.find('[data-part="slack-not-connected"]').exists()).toBe(true);
    expect(disconnected.find('[data-part="slack-triage"]').exists()).toBe(false);
    expect(api).not.toHaveBeenCalledWith('/api/slack/channels');
    disconnected.unmount();

    slackConnected = true;
    const connected = mountPage();
    await flushPromises();
    expect(connected.get('[data-part="slack-connected"]').text()).toContain('Acme');
    expect(connected.find('[data-part="slack-triage"] select').exists()).toBe(true);
    connected.unmount();
  });

  it('saves the signing secret through the BFF, says so and reads the app again (ADR-0077 §5)', async () => {
    slackConnected = true;
    const wrapper = mountPage(SlackPage);
    await flushPromises();
    api.mockClear();

    (wrapper.findComponent(SlackAppPanel).vm as unknown as { $emit: (event: string, value: string) => void }).$emit('saveSigningSecret', '0123456789abcdef0123456789abcdef');
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/installation/slack/signing-secret', { method: 'PUT', body: { signingSecret: '0123456789abcdef0123456789abcdef' } });
    expect(toasts.value.at(-1)).toMatchObject({ kind: 'success', message: 'Signing secret guardado.' });
    expect(api).toHaveBeenCalledWith('/api/installation/slack');
    wrapper.unmount();
  });

  it.each([
    ['INVALID_SLACK_TOKENS', 'El signing secret no tiene la forma esperada: 32 a 128 caracteres hexadecimales, de «Basic Information › App Credentials».'],
    ['SLACK_NOT_CONNECTED', 'Slack no está conectado en esta instalación.'],
  ])('says why the API refused the signing secret (%s)', async (code, message) => {
    slackConnected = true;
    signingSecretFails = code;
    const wrapper = mountPage(SlackPage);
    await flushPromises();

    (wrapper.findComponent(SlackAppPanel).vm as unknown as { $emit: (event: string, value: string) => void }).$emit('saveSigningSecret', 'zz');
    await flushPromises();

    expect(toasts.value.at(-1)).toMatchObject({ kind: 'error', message });
    wrapper.unmount();
  });

  it('says so when the triage channel cannot be read, and reads it again on retry, instead of leaving the section out silently', async () => {
    slackConnected = true;
    triageFails = true;
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="slack-triage"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="slack-triage-error"]').text()).toContain('No pudimos leer los canales de Slack.');

    triageFails = false;
    await wrapper.get('[data-part="slack-triage-error"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="slack-triage"] select').exists()).toBe(true);
    wrapper.unmount();
  });

  it('says a change was made even when the read after it fails, and shows that failure in the Slack section with a way to read it again', async () => {
    slackConnected = true;
    const wrapper = mountPage();
    await flushPromises();
    slackFails = true;
    (wrapper.findComponent(SlackAppPanel).vm as unknown as { $emit: (event: string) => void }).$emit('disconnect');
    await flushPromises();
    expect(toasts.value.map((toast) => toast.kind)).toEqual(['success']);
    expect(wrapper.find('[data-part="slack-error"]').exists()).toBe(true);

    slackFails = false;
    slackConnected = false;
    await wrapper.get('[data-part="slack-error"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="slack-error"]').exists()).toBe(false);
    expect(wrapper.find('[data-part="slack-not-connected"]').exists()).toBe(true);
    wrapper.unmount();
  });

  it('reads the Slack channels and the triage channel again when the page is retried', async () => {
    slackConnected = true;
    const wrapper = mountPage();
    await flushPromises();
    api.mockClear();

    (wrapper.findComponent(ConfigPage).vm as unknown as { $emit: (event: string) => void }).$emit('retry');
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/slack/channels');
    expect(api).toHaveBeenCalledWith('/api/installation/slack/triage-channel');
    wrapper.unmount();
  });

  // ADR-0070: the message content in integrations is a setting of the organization's Slack section, saved through the BFF.
  it('shows the message content setting in the Slack section and saves a change, saying so', async () => {
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.find('[data-part="slack"] [data-part="integration-content"]').exists()).toBe(true);

    (wrapper.findComponent(IntegrationContentPanel).vm as unknown as { $emit: (event: string, value: boolean) => void }).$emit('change', true);
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/installation/integration-content', { method: 'PUT', body: { contentInIntegrations: true } });
    expect(toasts.value.at(-1)?.message).toBe('Los hilos de Slack mostrarán el contenido de los mensajes.');
    wrapper.unmount();
  });

  // ADR-0140 §5: «Mensajes directos», the organization's switch for Slack direct messages, next to the message content setting.
  it('shows the direct messages setting next to the message content one, off, and saves a change, saying so', async () => {
    const wrapper = mountPage();
    await flushPromises();
    const section = wrapper.get('[data-part="slack"]');
    expect(section.find('[data-part="integration-content"]').exists()).toBe(true);
    expect(section.get('[data-part="slack-direct-messages"] h3').text()).toBe('Mensajes directos');
    expect((section.get('[data-part="slack-direct-messages"] input').element as HTMLInputElement).checked).toBe(false);

    (wrapper.findComponent(SlackDirectMessagesPanel).vm as unknown as { $emit: (event: string, value: boolean) => void }).$emit('change', true);
    await flushPromises();

    expect(api).toHaveBeenCalledWith('/api/installation/slack/direct-messages', { method: 'PUT', body: { enabled: true } });
    expect(toasts.value.at(-1)?.message).toBe('Tasuke Desk enviará avisos por mensaje directo de Slack a quien lo pida.');
    expect((wrapper.get('[data-part="slack-direct-messages"] input').element as HTMLInputElement).checked).toBe(true);
    wrapper.unmount();
  });

  it('says the direct messages setting could not be read, apart from the rest, with a retry', async () => {
    directMessagesFails = true;
    const wrapper = mountPage();
    await flushPromises();
    expect(wrapper.get('[data-part="slack-direct-messages-error"]').text()).toContain('No pudimos leer la configuración de los mensajes directos.');
    expect(wrapper.find('[data-part="integration-content"]').exists()).toBe(true);
    directMessagesFails = false;
    await wrapper.get('[data-part="slack-direct-messages-error"] button').trigger('click');
    await flushPromises();
    expect(wrapper.find('[data-part="slack-direct-messages"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
