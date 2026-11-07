// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import { nextTick } from 'vue';
import NotificationBell from '../NotificationBell.vue';
import type { BellItem } from '../../../utils/notifications';

const items: BellItem[] = [
  { id: 'n1', kind: 'TICKET_ASSIGNED', ticketNumber: 'IBU-4', productName: 'iBuilder', createdAt: '2026-10-13T10:00:00.000Z', read: false },
  { id: 'n2', kind: 'CUSTOMER_MESSAGE', ticketNumber: 'IBU-9', productName: 'iBuilder', createdAt: '2026-10-13T09:00:00.000Z', read: true },
];
const base = { unreadCount: 1, items, status: 'success' as const, hasMore: false };
const mountBell = (props: Record<string, unknown> = {}) => mount(NotificationBell, { props: { ...base, ...props } as never, attachTo: document.body });

describe('the notification bell', () => {
  it('is a button that says how many notices are unread, with the number on its badge', () => {
    const wrapper = mountBell({ unreadCount: 3 });
    const button = wrapper.get('[data-part="bell"]');
    expect(button.attributes('aria-label')).toBe('Avisos: 3 sin leer');
    expect(button.attributes('aria-expanded')).toBe('false');
    expect(wrapper.get('[data-part="bell-badge"]').text()).toBe('3');
    wrapper.unmount();
  });

  it('shows no badge and says so when nothing is unread', () => {
    const wrapper = mountBell({ unreadCount: 0 });
    expect(wrapper.find('[data-part="bell-badge"]').exists()).toBe(false);
    expect(wrapper.get('[data-part="bell"]').attributes('aria-label')).toBe('Avisos: nada sin leer');
    wrapper.unmount();
  });

  // DESIGN.md, Tasu usage: the round avatar beside the unread count, and once at the head of the notices it opens, never on each notice.
  it('shows Tasu\'s round avatar beside the count while something is unread, and the plain bell otherwise', () => {
    const unread = mountBell({ unreadCount: 3 });
    const avatar = unread.get('[data-part="bell"] [data-part="tasu"]');
    expect(avatar.classes()).toContain('tasu--avatar');
    expect(avatar.attributes('alt')).toBe(''); // the button's name says the count
    unread.unmount();
    const none = mountBell({ unreadCount: 0 });
    expect(none.find('[data-part="bell"] [data-part="tasu"]').exists()).toBe(false);
    expect(none.find('[data-part="bell"] svg').exists()).toBe(true);
    none.unmount();
  });

  it('puts one avatar at the head of the notices, none on the notices themselves', () => {
    const wrapper = mountBell({ open: true, unreadCount: 0 });
    expect(wrapper.findAll('[data-part="menu-panel"] [data-part="tasu"]')).toHaveLength(1);
    expect(wrapper.get('.bell__head').find('[data-part="tasu"]').exists()).toBe(true);
    expect(wrapper.find('.bell__list [data-part="tasu"]').exists()).toBe(false);
    wrapper.unmount();
  });

  it('opens on click and lists each notice in words of its kind, with its product, the unread ones marked', async () => {
    const wrapper = mountBell();
    await wrapper.get('[data-part="bell"]').trigger('click');
    expect(wrapper.emitted('update:open')?.[0]).toEqual([true]);
    await wrapper.setProps({ open: true });
    const rows = wrapper.findAll('[data-part="notification"]');
    expect(rows.map((row) => row.get('[data-part="notification-text"]').text())).toEqual(['Te asignaron IBU-4', 'El cliente escribió en IBU-9']);
    expect(rows[0]?.text()).toContain('iBuilder');
    expect(rows.map((row) => row.attributes('data-unread'))).toEqual(['true', 'false']);
    expect(rows[0]?.get('.sr-only').text()).toBe('Sin leer');
    wrapper.unmount();
  });

  it('words an escalation to the agent\'s team, and a kind it does not know yet without failing', () => {
    const more: BellItem[] = [
      { ...items[0], id: 'n3', kind: 'ESCALATION_OPENED', ticketNumber: 'IBU-5' } as BellItem,
      { ...items[0], id: 'n4', kind: 'SOMETHING_NEW', ticketNumber: 'IBU-6' } as BellItem,
    ];
    const wrapper = mountBell({ open: true, items: more });
    expect(wrapper.findAll('[data-part="notification-text"]').map((text) => text.text())).toEqual(['Derivaron IBU-5 a tu equipo', 'Novedad en IBU-6']);
    wrapper.unmount();
  });

  // ADR-0058 §5: an SLA notice names the target it is about (first response or resolution), and still reads without it.
  it('words the SLA notices by the target they are about', () => {
    const notices = [
      { ...items[0], id: 's1', kind: 'SLA_AT_RISK', ticketNumber: 'IBU-7', slaClock: 'FIRST_RESPONSE' },
      { ...items[0], id: 's2', kind: 'SLA_AT_RISK', ticketNumber: 'IBU-7', slaClock: 'RESOLUTION' },
      { ...items[0], id: 's3', kind: 'SLA_BREACHED', ticketNumber: 'IBU-8', slaClock: 'FIRST_RESPONSE' },
      { ...items[0], id: 's4', kind: 'SLA_BREACHED', ticketNumber: 'IBU-8', slaClock: 'RESOLUTION' },
      { ...items[0], id: 's5', kind: 'SLA_BREACHED', ticketNumber: 'IBU-9' },
    ] as BellItem[];
    const wrapper = mountBell({ open: true, items: notices });
    expect(wrapper.findAll('[data-part="notification-text"]').map((text) => text.text())).toEqual([
      'El ticket IBU-7 está en riesgo de vencer la primera respuesta',
      'El ticket IBU-7 está en riesgo de vencer la resolución',
      'El ticket IBU-8 venció la primera respuesta',
      'El ticket IBU-8 venció la resolución',
      'El ticket IBU-9 venció su SLA',
    ]);
    wrapper.unmount();
  });

  // ADR-0058 §6: the level clocks of an escalation have notices of their own, worded by the clock (to take it, to resolve it); a clock the bell does not know reads as the kind alone.
  it('words a bounce notice with why the reply bounced, and without it when the code is unknown', () => {
    const notices = [
      { ...items[0], id: 'b1', kind: 'REPLY_BOUNCED', ticketNumber: 'IBU-3', bounceCode: 'UNKNOWN_RECIPIENT' },
      { ...items[0], id: 'b2', kind: 'REPLY_BOUNCED', ticketNumber: 'IBU-4' },
      { ...items[0], id: 'b3', kind: 'REPLY_BOUNCED', ticketNumber: 'IBU-5', bounceCode: 'SOMETHING_NEW' },
    ] as BellItem[];
    const wrapper = mountBell({ open: true, items: notices });
    expect(wrapper.findAll('[data-part="notification-text"]').map((text) => text.text())).toEqual([
      'Una respuesta de IBU-3 no se entregó: la dirección del cliente no existe',
      'Una respuesta de IBU-4 no se entregó',
      'Una respuesta de IBU-5 no se entregó',
    ]);
    wrapper.unmount();
  });

  it('words the escalation SLA notices by the clock they are about', () => {
    const notices = [
      { ...items[0], id: 'e1', kind: 'ESCALATION_SLA_AT_RISK', ticketNumber: 'IBU-3', slaClock: 'TAKE' },
      { ...items[0], id: 'e2', kind: 'ESCALATION_SLA_AT_RISK', ticketNumber: 'IBU-3', slaClock: 'RESOLVE' },
      { ...items[0], id: 'e3', kind: 'ESCALATION_SLA_BREACHED', ticketNumber: 'IBU-4', slaClock: 'TAKE' },
      { ...items[0], id: 'e4', kind: 'ESCALATION_SLA_BREACHED', ticketNumber: 'IBU-4', slaClock: 'RESOLVE' },
      { ...items[0], id: 'e5', kind: 'ESCALATION_SLA_BREACHED', ticketNumber: 'IBU-5' },
      { ...items[0], id: 'e6', kind: 'ESCALATION_SLA_AT_RISK', ticketNumber: 'IBU-6', slaClock: 'FIRST_RESPONSE' },
    ] as BellItem[];
    const wrapper = mountBell({ open: true, items: notices });
    expect(wrapper.findAll('[data-part="notification-text"]').map((text) => text.text())).toEqual([
      'La derivación del ticket IBU-3 está en riesgo de vencer el plazo para tomarla',
      'La derivación del ticket IBU-3 está en riesgo de vencer el plazo para resolverla',
      'La derivación del ticket IBU-4 venció el plazo para tomarla',
      'La derivación del ticket IBU-4 venció el plazo para resolverla',
      'La derivación del ticket IBU-5 venció su plazo',
      'La derivación del ticket IBU-6 está en riesgo de vencer su plazo',
    ]);
    wrapper.unmount();
  });

  it('reads an SLA target it does not know without failing', () => {
    const notices = [{ ...items[0], id: 'e2', kind: 'SLA_AT_RISK', ticketNumber: 'IBU-4', slaClock: 'SOMETHING_NEW' }] as unknown as BellItem[];
    const wrapper = mountBell({ open: true, items: notices });
    expect(wrapper.findAll('[data-part="notification-text"]').map((text) => text.text())).toEqual(['El ticket IBU-4 está en riesgo de vencer su SLA']);
    wrapper.unmount();
  });

  it('words what the help desk hears of its escalations (ADR-0056 §2)', () => {
    const more: BellItem[] = (['ESCALATION_INFORMATION_REQUESTED', 'ESCALATION_RESOLVED', 'ESCALATION_RETURNED'] as const).map((kind, index) => ({ ...items[0], id: `e${String(index)}`, kind, ticketNumber: 'IBU-9' }) as BellItem);
    const wrapper = mountBell({ open: true, items: more });
    expect(wrapper.findAll('[data-part="notification-text"]').map((text) => text.text())).toEqual([
      'El especialista pidió información en la derivación de IBU-9',
      'Se resolvió la derivación de IBU-9',
      'Devolvieron la derivación de IBU-9',
    ]);
    wrapper.unmount();
  });

  // ADR-0071 §5, §9: an escalation assigned to the agent, taken from them, or released back to their team.
  it('words the assignments and the releases of an escalation', () => {
    const more: BellItem[] = (['ESCALATION_ASSIGNED', 'ESCALATION_UNASSIGNED', 'ESCALATION_RELEASED'] as const).map((kind, index) => ({ ...items[0], id: `a${String(index)}`, kind, ticketNumber: 'IBU-9' }) as BellItem);
    const wrapper = mountBell({ open: true, items: more });
    expect(wrapper.findAll('[data-part="notification-text"]').map((text) => text.text())).toEqual([
      'Te asignaron la derivación de IBU-9',
      'Ya no tienes la derivación de IBU-9',
      'Soltaron la derivación de IBU-9: espera que alguien del equipo la tome',
    ]);
    wrapper.unmount();
  });

  it('words a rename of the agent with their name now and where it came from, with no ticket or product (ADR-0102 §3.6)', async () => {
    const renamed: BellItem[] = [
      { id: 'a1', kind: 'AGENT_RENAMED', source: 'account', ticketNumber: '', productName: '', createdAt: '2026-10-13T11:00:00.000Z', read: false, rename: { name: 'Ada Lovelace', provider: 'Google Workspace' } },
      { id: 'a2', kind: 'AGENT_RENAMED', source: 'account', ticketNumber: '', productName: '', createdAt: '2026-10-13T10:00:00.000Z', read: true, rename: { name: 'Ada Lovelace' } },
    ];
    const wrapper = mountBell({ items: renamed });
    await wrapper.get('[data-part="bell"]').trigger('click');
    const texts = wrapper.findAll('[data-part="notification-text"]').map((text) => text.text());
    expect(texts).toEqual(['Tu nombre visible ahora es Ada Lovelace, tomado de Google Workspace', 'Un administrador cambió tu nombre visible a Ada Lovelace']);
    expect(wrapper.get('[data-part="notification"]').text()).not.toContain(' · ');
    wrapper.unmount();
  });

  it('words the removal of the agent\'s image by an administrator with its reason, and without it when the bell does not know the reason (ADR-0102 §2.10)', async () => {
    const removed = (id: string, reason: string): BellItem => ({ id, kind: 'AGENT_AVATAR_REMOVED', source: 'account', ticketNumber: '', productName: '', createdAt: '2026-10-13T11:00:00.000Z', read: false, avatarRemoval: { reason } });
    const wrapper = mountBell({ items: [removed('a1', 'INAPPROPRIATE'), removed('a2', 'IMPERSONATION'), removed('a3', 'OTHER'), removed('a4', 'SOMETHING_NEW')] });
    await wrapper.get('[data-part="bell"]').trigger('click');
    expect(wrapper.findAll('[data-part="notification-text"]').map((text) => text.text())).toEqual([
      'Un administrador quitó tu imagen de perfil por contenido inapropiado',
      'Un administrador quitó tu imagen de perfil por suplantación de identidad',
      'Un administrador quitó tu imagen de perfil por otro motivo',
      'Un administrador quitó tu imagen de perfil',
    ]);
    wrapper.unmount();
  });

  it('asks to open a notice and to mark all read', async () => {
    const wrapper = mountBell({ open: true });
    await wrapper.findAll('[data-part="notification"]')[1]?.trigger('click');
    await wrapper.get('[data-part="mark-all"]').trigger('click');
    expect(wrapper.emitted('select')).toEqual([['n2']]);
    expect(wrapper.emitted('mark-all')).toHaveLength(1);
    wrapper.unmount();
  });

  it('does not offer to mark all read when nothing is unread', () => {
    const wrapper = mountBell({ open: true, unreadCount: 0 });
    expect(wrapper.get('[data-part="mark-all"]').attributes('disabled')).toBeDefined();
    wrapper.unmount();
  });

  it('says there is nothing yet, that it is loading, or that it failed with a way to retry', async () => {
    const wrapper = mountBell({ open: true, items: [], unreadCount: 0 });
    expect(wrapper.text()).toContain('No tienes avisos.');
    await wrapper.setProps({ status: 'pending' });
    expect(wrapper.text()).toContain('Cargando avisos…');
    await wrapper.setProps({ status: 'error' });
    await wrapper.get('[data-part="retry"]').trigger('click');
    expect(wrapper.emitted('retry')).toHaveLength(1);
    wrapper.unmount();
  });

  it('offers the next page when there is one', async () => {
    const wrapper = mountBell({ open: true, hasMore: true });
    await wrapper.get('[data-part="more"]').trigger('click');
    expect(wrapper.emitted('more')).toHaveLength(1);
    wrapper.unmount();
  });

  it('announces politely when new notices arrive, never on the first count', async () => {
    const wrapper = mountBell({ unreadCount: null });
    const live = wrapper.get('[data-part="bell-live"]');
    expect(live.attributes('aria-live')).toBe('polite');
    await wrapper.setProps({ unreadCount: 2 });
    await nextTick();
    expect(live.text()).toBe('');
    await wrapper.setProps({ unreadCount: 3 });
    await nextTick();
    expect(live.text()).toBe('Tienes 3 avisos sin leer');
    wrapper.unmount();
  });
  it('says a low rating by the label of its scale: a thumbs-down is «Mal», never «0» (ADR-0086 §7)', async () => {
    const lowRatings: BellItem[] = [
      { id: 'n3', kind: 'SATISFACTION_LOW_RATING', ticketNumber: 'IBU-5', productName: 'iBuilder', createdAt: '2026-10-13T10:00:00.000Z', read: false, satisfactionRating: 0, satisfactionScale: 'THUMBS' },
      { id: 'n4', kind: 'SATISFACTION_LOW_RATING', ticketNumber: 'IBU-6', productName: 'iBuilder', createdAt: '2026-10-13T09:00:00.000Z', read: false, satisfactionRating: 2, satisfactionScale: 'ONE_TO_FIVE' },
    ];
    const wrapper = mountBell({ items: lowRatings, open: true });
    await nextTick();
    const text = document.body.textContent ?? '';
    expect(text).toContain('Calificación baja de satisfacción (Mal) en IBU-5');
    expect(text).toContain('Calificación baja de satisfacción (2) en IBU-6');
    expect(text).not.toContain('(0)');
    wrapper.unmount();
  });
});
