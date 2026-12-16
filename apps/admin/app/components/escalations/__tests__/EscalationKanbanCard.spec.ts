// @vitest-environment happy-dom
import { mount } from '@vue/test-utils';
import { describe, expect, it } from 'vitest';
import type { EscalationSummary } from '@tasuke/sdk';
import es from '../../../../i18n/locales/es.json';
import { createLookup } from '../../../utils/directory';
import type { QueueTicket } from '../../../utils/escalations';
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
  agents: [],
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
};
const ticket: QueueTicket = { number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar', priority: 'HIGH', topicId: 't-charges', tagIds: ['g-vip', 'g-urgent'] };
const NuxtLink = { props: ['to'], template: '<a :href="String(to)"><slot /></a>' };
const card = (first: QueueTicket | null) =>
  mount(EscalationKanbanCard, { props: { item, tickets: { tk1: first, tk2: { ...ticket, topicId: null, tagIds: [] } }, lookup, now: NOW, to: '/escalations/e1' }, global: { stubs: { NuxtLink } } });

// ADR-0155: the card shows what its row shows of the ticket, its topic and its tags included.
describe('a card of the escalation board', () => {
  it('shows the topic path and the tags of the first ticket, after what it is about', () => {
    const wrapper = card(ticket);
    const marks = wrapper.get('[data-part="ticket-marks"]');
    expect(marks.get('[data-part="topic"]').text()).toBe(`${es.escalations.queue.topic} ${['Facturación', 'Cobros'].join(es.common.pathSeparator)}`);
    expect(marks.findAll('[data-part="tag"]').map((tag) => tag.text())).toEqual(['VIP', 'Urgente']);
    const order = wrapper.findAll('[data-part="subject"], [data-part="ticket-marks"], [data-part="team"]').map((part) => part.attributes('data-part'));
    expect(order).toEqual(['subject', 'ticket-marks', 'team']);
  });

  it('shows neither when the first ticket has none, or cannot be read', () => {
    expect(card({ ...ticket, topicId: null, tagIds: [] }).find('[data-part="ticket-marks"]').exists()).toBe(false);
    expect(card(null).find('[data-part="ticket-marks"]').exists()).toBe(false);
  });
});
