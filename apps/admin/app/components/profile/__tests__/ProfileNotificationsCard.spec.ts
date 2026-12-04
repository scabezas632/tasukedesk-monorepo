// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import ProfileNotificationsCard from '../ProfileNotificationsCard.vue';

type Notifications = Record<string, Record<string, boolean>>;
const make = (props: { notifications?: Notifications; slackStatus?: string; slackFailed?: boolean } = {}) =>
  mount(ProfileNotificationsCard, { props: { notifications: {}, errors: {}, slackStatus: 'AVAILABLE', slackFailed: false, ...props } });
const row = (wrapper: ReturnType<typeof make>, kind: string) => wrapper.get(`[data-part="notification-kind"][data-kind="${kind}"]`);
const slackBox = (wrapper: ReturnType<typeof make>, kind: string) => row(wrapper, kind).get('input[data-part="slack"]');

/** ADR-0140 §3: the Slack column of «Notificaciones», off by default for every kind; the bell's own column stays as it was (ADR-0102 §6). */
describe('the notifications card', () => {
  it('says its purpose and its footer with Slack in it', () => {
    const wrapper = make();
    expect(wrapper.text()).toContain('Todo queda siempre en la campana. Elige qué además suena o aparece como aviso, y qué te llega por mensaje directo de Slack.');
    expect(wrapper.text()).toContain('El correo como canal de aviso llegará más adelante.');
    expect(wrapper.text()).not.toContain('El correo y Slack como canales');
  });

  it('lists «Tickets de lo que sigo» first and a «Slack» column next to «Sonido y aviso»', () => {
    const wrapper = make();
    expect(wrapper.findAll('thead th').map((cell) => cell.text())).toEqual(['Tipo', 'Sonido y aviso', 'Slack']);
    expect(wrapper.get('[data-part="notification-kind"]').attributes('data-kind')).toBe('SUBSCRIPTION_TICKET');
    expect(row(wrapper, 'SUBSCRIPTION_TICKET').text()).toContain('Tickets de lo que sigo');
  });

  it('shows Slack off for every kind until the agent turns it on, the unsilenceable ones included', () => {
    const wrapper = make({ notifications: { CUSTOMER_MESSAGE: { SLACK: true }, SLA_BREACHED: { SLACK: true } } });
    const checked = wrapper.findAll('input[data-part="slack"]').filter((box) => (box.element as HTMLInputElement).checked);
    expect(checked).toHaveLength(2);
    expect((slackBox(wrapper, 'CUSTOMER_MESSAGE').element as HTMLInputElement).checked).toBe(true);
    expect((slackBox(wrapper, 'SLA_BREACHED').element as HTMLInputElement).checked).toBe(true);
    expect((slackBox(wrapper, 'TICKET_ASSIGNED').element as HTMLInputElement).checked).toBe(false);
    expect(row(wrapper, 'TICKET_ASSIGNED').find('[data-part="always"]').exists()).toBe(true);
  });

  it('says what a Slack change is, kind by kind, for the page to save', async () => {
    const wrapper = make();
    await slackBox(wrapper, 'SLA_BREACHED').setValue(true);
    await slackBox(wrapper, 'SUBSCRIPTION_TICKET').setValue(true);
    expect(wrapper.emitted('saveSlack')).toEqual([
      ['SLA_BREACHED', true, 'Un SLA venció por Slack: activado. Guardado.'],
      ['SUBSCRIPTION_TICKET', true, 'Tickets de lo que sigo por Slack: activado. Guardado.'],
    ]);
    expect(wrapper.emitted('save')).toBeUndefined();
  });

  it.each([
    ['ORGANIZATION_OFF', 'Tu organización todavía no activó los mensajes directos de Slack'],
    ['NO_SLACK_USER', 'No encontramos tu usuario de Slack con tu correo'],
  ])('disables the column when %s, and says why in visible text every box points to', (slackStatus, reason) => {
    const wrapper = make({ slackStatus });
    const boxes = wrapper.findAll('input[data-part="slack"]');
    expect(boxes.length).toBeGreaterThan(0);
    const note = wrapper.get('[data-part="slack-reason"]');
    expect(note.text()).toBe(reason);
    expect(boxes.every((box) => box.attributes('disabled') !== undefined && box.attributes('aria-describedby') === note.attributes('id'))).toBe(true);
  });

  it('disables the column while it is not known, with no reason to give yet', () => {
    const wrapper = make({ slackStatus: undefined as unknown as string });
    expect(wrapper.findAll('input[data-part="slack"]').every((box) => box.attributes('disabled') !== undefined)).toBe(true);
    expect(wrapper.find('[data-part="slack-reason"]').exists()).toBe(false);
  });

  it('disables the column when the read failed, with the retry of the other cards', async () => {
    const wrapper = make({ slackFailed: true, slackStatus: undefined as unknown as string });
    expect(wrapper.get('[data-part="slack-failed"]').text()).toContain('No pudimos saber si puedes recibir mensajes directos de Slack.');
    expect(wrapper.findAll('input[data-part="slack"]').every((box) => box.attributes('disabled') !== undefined)).toBe(true);
    await wrapper.get('[data-part="slack-failed"] button').trigger('click');
    expect(wrapper.emitted('retrySlack')).toHaveLength(1);
  });

  // The bell's column is as it was: a checkbox per kind but the two that always sound, saved at once.
  it('keeps the sound and pop-up column as it was', async () => {
    const wrapper = make({ notifications: { CUSTOMER_MESSAGE: { PANEL: false } }, slackStatus: 'ORGANIZATION_OFF' });
    const box = row(wrapper, 'CUSTOMER_MESSAGE').get('input[data-part="alerts"]');
    expect((box.element as HTMLInputElement).checked).toBe(false);
    expect(box.attributes('disabled')).toBeUndefined();
    expect(row(wrapper, 'SLA_BREACHED').find('input[data-part="alerts"]').exists()).toBe(false);
    await box.setValue(true);
    expect(wrapper.emitted('save')).toEqual([['CUSTOMER_MESSAGE', true, 'El cliente escribió: con sonido y aviso. Guardado.']]);
  });
});
