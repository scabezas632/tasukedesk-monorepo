// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import type { SlackDirectMessagesSetting } from '@tasuke/sdk';
import { describe, expect, it } from 'vitest';
import SlackDirectMessagesPanel from '../SlackDirectMessagesPanel.vue';

const make = (setting: SlackDirectMessagesSetting, busy = false) => mount(SlackDirectMessagesPanel, { props: { setting, busy } });

/** ADR-0140 §5: «Mensajes directos» on the organization's Slack section (presentational: the page saves it). */
describe('the Slack direct messages setting', () => {
  it('says what it is and that the manifest comes first, with the box off by default', () => {
    const wrapper = make({ enabled: false, updatedAt: null });
    const section = wrapper.get('[data-part="slack-direct-messages"]');
    expect(section.get('h3').text()).toBe('Mensajes directos');
    expect(section.text()).toContain('Tasuke Desk avisa por mensaje directo de Slack a quien lo pida en su perfil. Antes de activarlo, actualiza el manifiesto de la app: la pestaña «Mensajes» queda encendida y de solo lectura.');
    expect(section.get('label').text()).toBe('Enviar avisos por mensaje directo');
    expect((section.get('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(false);
  });

  it('turns it on, and off, at once', async () => {
    const off = make({ enabled: false, updatedAt: null });
    await off.get('input[type="checkbox"]').setValue(true);
    expect(off.emitted('change')).toEqual([[true]]);
    const on = make({ enabled: true, updatedAt: '2026-12-03T10:00:00.000Z' });
    expect((on.get('input[type="checkbox"]').element as HTMLInputElement).checked).toBe(true);
    await on.get('input[type="checkbox"]').setValue(false);
    expect(on.emitted('change')).toEqual([[false]]);
  });

  it('says when it last changed, and nothing while it never did', () => {
    expect(make({ enabled: true, updatedAt: '2026-12-03T10:00:00.000Z' }).text()).toContain('Último cambio:');
    expect(make({ enabled: false, updatedAt: null }).text()).not.toContain('Último cambio');
  });

  it('is disabled while a change is being saved', () => {
    expect(make({ enabled: false, updatedAt: null }, true).get('input[type="checkbox"]').attributes('disabled')).toBeDefined();
  });
});
