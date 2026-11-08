// @vitest-environment happy-dom
import { flushPromises, mount } from '@vue/test-utils';
import type { SlackApp } from '@tasuke/sdk';
import { afterEach, describe, expect, it } from 'vitest';
import SlackAppPanel from '../SlackAppPanel.vue';

const app = (overrides: Partial<SlackApp> = {}): SlackApp => ({ connected: false, workspace: null, connectedAt: null, sealingAvailable: true, signingSecretSaved: false, manifest: 'display_information:\n  name: Tasuke Desk\n', ...overrides });
const make = (value: SlackApp) => mount(SlackAppPanel, { props: { app: value }, attachTo: document.body });
afterEach(() => {
  document.body.innerHTML = '';
});

describe('the Slack app on the «Instalación» page (ADR-0054 §2-3)', () => {
  it('shows the manifest to create the app from and the steps', () => {
    const wrapper = make(app());

    expect((wrapper.get('[data-part="slack-manifest"]').element as HTMLTextAreaElement).value).toContain('name: Tasuke Desk');
    expect(wrapper.findAll('[data-part="slack-steps"] li')).toHaveLength(6);
    expect(wrapper.find('[data-part="slack-not-connected"]').exists()).toBe(true);
    wrapper.unmount();
  });

  /** ADR-0074 §7: the Home tab arrives with the manifest, so an app created before has none until its manifest is edited, never a new app. */
  it('warns that an app created before has no Home tab until its manifest is updated', () => {
    const wrapper = make(app({ connected: true, workspace: { teamId: 'T1', teamName: 'Acme', botUserId: 'U1' } }));

    const notice = wrapper.get('[data-part="slack-manifest-update"]').text();
    expect(notice).toContain('Inicio');
    expect(notice).toContain('App Manifest');
    expect(notice).toContain('No crees una app nueva');
    wrapper.unmount();
  });

  it('sends both tokens from password fields and forgets them at once', async () => {
    const wrapper = make(app());
    expect(wrapper.get('[data-part="bot-token"] input').attributes('type')).toBe('password');
    expect(wrapper.get('[data-part="app-token"] input').attributes('type')).toBe('password');

    await wrapper.get('[data-part="bot-token"] input').setValue(' xoxb-1 ');
    await wrapper.get('[data-part="app-token"] input').setValue('xapp-1');
    await wrapper.get('form').trigger('submit');
    await flushPromises();

    expect(wrapper.emitted('connect')).toEqual([[{ botToken: 'xoxb-1', appToken: 'xapp-1' }]]);
    expect((wrapper.get('[data-part="bot-token"] input').element as HTMLInputElement).value).toBe('');
    expect((wrapper.get('[data-part="app-token"] input').element as HTMLInputElement).value).toBe('');
    wrapper.unmount();
  });

  it('sends nothing while a token is missing', async () => {
    const wrapper = make(app());
    await wrapper.get('[data-part="bot-token"] input').setValue('xoxb-1');
    await wrapper.get('form').trigger('submit');

    expect(wrapper.emitted('connect')).toBeUndefined();
    wrapper.unmount();
  });

  it('shows the connected workspace, never a token, and disconnects only once confirmed', async () => {
    const wrapper = make(app({ connected: true, workspace: { teamId: 'T1', teamName: 'Acme', botUserId: 'U1' }, connectedAt: '2026-10-13T12:00:00.000Z' }));
    expect(wrapper.get('[data-part="slack-connected"]').text()).toContain('Acme');

    await wrapper.get('[data-part="disconnect-slack"]').trigger('click');
    expect(wrapper.emitted('disconnect')).toBeUndefined();
    await wrapper.get('dialog [data-part="confirm-disconnect"]').trigger('click');

    expect(wrapper.emitted('disconnect')).toEqual([[]]);
    wrapper.unmount();
  });

  /** ADR-0077 §5: the signing secret is pasted here, write-only: the panel only says whether one is saved. */
  describe('the signing secret', () => {
    const connected = (signingSecretSaved: boolean) => app({ connected: true, workspace: { teamId: 'T1', teamName: 'Acme', botUserId: 'U1' }, signingSecretSaved });

    it('is offered only for a connected app, from a password field with the shape it takes', () => {
      expect(make(app()).find('[data-part="signing-secret-form"]').exists()).toBe(false);
      document.body.innerHTML = '';

      const wrapper = make(connected(false));
      const field = wrapper.get('[data-part="signing-secret-input"] input');
      expect(field.attributes('type')).toBe('password');
      expect(field.attributes('autocomplete')).toBe('off');
      expect(wrapper.get('[data-part="signing-secret-input"]').text()).toContain('32 a 128 caracteres hexadecimales');
      expect(wrapper.get('[data-part="signing-secret-state"]').text()).toBe('Sin guardar: Slackbot no se puede habilitar hasta que lo guardes.');
      wrapper.unmount();
    });

    it('says only that one is saved, never its value, and offers to replace it', () => {
      const wrapper = make(connected(true));

      expect(wrapper.get('[data-part="signing-secret-state"]').text()).toBe('Guardado. No se vuelve a mostrar: solo se reemplaza.');
      expect((wrapper.get('[data-part="signing-secret-input"] input').element as HTMLInputElement).value).toBe('');
      expect(wrapper.get('[data-part="save-signing-secret"]').text()).toBe('Reemplazar el signing secret');
      wrapper.unmount();
    });

    it('sends the pasted secret, trimmed, and forgets it at once', async () => {
      const wrapper = make(connected(false));
      await wrapper.get('[data-part="signing-secret-input"] input').setValue(' 0123456789abcdef0123456789abcdef ');

      await wrapper.get('[data-part="signing-secret-form"]').trigger('submit');

      expect(wrapper.emitted('saveSigningSecret')).toEqual([['0123456789abcdef0123456789abcdef']]);
      expect(wrapper.emitted('connect')).toBeUndefined();
      expect((wrapper.get('[data-part="signing-secret-input"] input').element as HTMLInputElement).value).toBe('');
      wrapper.unmount();
    });

    it('sends nothing while the field is empty', async () => {
      const wrapper = make(connected(false));

      await wrapper.get('[data-part="signing-secret-form"]').trigger('submit');

      expect(wrapper.emitted('saveSigningSecret')).toBeUndefined();
      wrapper.unmount();
    });

    it('is not offered without a master key', () => {
      const wrapper = make({ ...connected(false), sealingAvailable: false });

      expect(wrapper.find('[data-part="signing-secret-form"]').exists()).toBe(false);
      wrapper.unmount();
    });
  });

  it('offers no form without a master key, and says why', () => {
    const wrapper = make(app({ sealingAvailable: false }));

    expect(wrapper.find('form').exists()).toBe(false);
    expect(wrapper.find('[data-part="slack-no-sealing"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
