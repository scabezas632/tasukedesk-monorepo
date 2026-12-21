// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it, vi } from 'vitest';
import type { EscalationSummary } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { createLookup } from '../../../utils/directory';
import { createEscalationMoves } from '../../../utils/escalation-moves';
import type { QueueTicket } from '../../../utils/escalations';
import { specialist } from './fixtures';
import EscalationKanbanCard from '../EscalationKanbanCard.vue';

const NOW = Date.parse('2026-10-15T12:00:00.000Z');
const lookup = createLookup({
  defaultNewStatusId: '',
  statuses: [],
  topics: [
    { id: 't-billing', name: 'Facturación', parentTopicId: null, depth: 1, archived: false, productId: 'p' },
    { id: 't-charges', name: 'Cobros', parentTopicId: 't-billing', depth: 2, archived: false, productId: 'p' },
  ],
  teams: [{ id: 'tech', name: 'Tecnología', level: 2, helpDesk: false, memberIds: [], productId: 'p' }],
  agents: [{ id: 'tomas', displayName: 'Tomás Técnico', active: true }],
  companies: [],
  tags: [
    { id: 'g-vip', name: 'VIP', color: null, archived: false, productId: 'p' },
    { id: 'g-urgent', name: 'Urgente', color: null, archived: false, productId: 'p' },
  ],
});
const item: EscalationSummary = {
  id: 'e1',
  ticketIds: ['tk1', 'tk2'],
  tickets: [],
  state: 'PENDING',
  teamId: 'tech',
  level: 2,
  redirectCount: 0,
  takerId: null,
  productId: 'p',
  ownerTeamId: 'desk',
  openedAt: '2026-10-13T10:00:00.000Z',
  legStartedAt: '2026-10-15T09:00:00.000Z',
  sla: { take: { state: 'RUNNING', standing: 'AT_RISK', dueAt: '2026-10-15T12:40:00.000Z' }, resolve: { state: 'RUNNING', standing: 'ON_TIME', dueAt: '2026-10-16T12:00:00.000Z' } },
};
const ticket: QueueTicket = { number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH', topicId: 't-charges', tagIds: ['g-vip', 'g-urgent'] };
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const api = vi.fn(() => Promise.resolve({}));
const card = (first: QueueTicket | null, props: Record<string, unknown> = {}) =>
  mount(EscalationKanbanCard, {
    props: { item, tickets: { tk1: first, tk2: ticket }, lookup, now: NOW, to: '/escalations/e1', me: specialist, moves: createEscalationMoves({ api, refresh: () => Promise.resolve() }), ...props },
    global: { stubs: { NuxtLink } },
  });

// ADR-0161 §6: the card of the inbox with the facts of an escalation.
describe('a card of the escalation board', () => {
  it('reads from the tape down: the wait, the number and the other tickets, the subject, the team, the topic and the first tag', () => {
    const wrapper = card(ticket);
    expect(wrapper.findAll('[data-part]').map((part) => part.attributes('data-part')).filter((part) => ['tape', 'code', 'wait', 'number', 'more', 'subject', 'team', 'topic', 'item-tags', 'sla-badge', 'take', 'escalation-menu'].includes(part ?? ''))).toEqual(
      expect.arrayContaining(['wait', 'number', 'more', 'subject', 'team', 'topic', 'item-tags', 'sla-badge', 'take', 'escalation-menu']),
    );
    expect(wrapper.get('[data-part="more"]').text()).toContain('+1');
    expect(wrapper.get('[data-part="team"]').text()).toBe('Tecnología');
    expect(wrapper.get('[data-part="level"]').text()).toBe('Nivel 2');
    expect(wrapper.get('[data-part="topic"]').attributes('title')).toBe(['Facturación', 'Cobros'].join(es.common.pathSeparator));
    expect(wrapper.findAll('[data-part="tag"]').map((tag) => tag.text())).toEqual(['VIP']);
  });

  it('shows the start of the message only in the place of a subject', () => {
    expect(card(ticket).find('[data-part="excerpt"]').exists()).toBe(false);
    expect(card({ ...ticket, subject: null }).get('[data-part="excerpt"]').text()).toBe('No puedo exportar');
  });

  it('leaves out the line of the topic and the tags when the first ticket has none, or cannot be read', () => {
    for (const first of [{ ...ticket, topicId: null, tagIds: [] }, null]) {
      const wrapper = card(first);
      expect(wrapper.find('[data-part="topic"]').exists()).toBe(false);
      expect(wrapper.find('[data-part="item-tags"]').exists()).toBe(false);
    }
  });

  it('says the clock in short words at its foot, beside who holds it or the button that takes it', async () => {
    const wrapper = card(ticket);
    expect(wrapper.get('[data-part="sla-text"]').text()).toBe('Vence en 40 min');
    await wrapper.get('[data-part="take"]').trigger('click');
    expect(api).toHaveBeenLastCalledWith('/api/escalations/e1/take', { method: 'POST' });
    expect(card(ticket, { item: { ...item, state: 'IN_PROGRESS', takerId: 'tomas' } }).get('[data-part="holder"]').text()).toBe('Tomás Técnico');
  });

  it('names the product where the board mixes several', () => {
    expect(card(ticket).find('[data-part="product"]').exists()).toBe(false);
    expect(card(ticket, { product: 'Portal de obras' }).get('[data-part="product"]').text()).toBe('Portal de obras');
  });
});
