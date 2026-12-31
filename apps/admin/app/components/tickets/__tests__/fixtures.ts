import { ref } from 'vue';
import type { AgentTicketView, Product } from '@tasuke/sdk';
import { createLookup } from '../../../utils/directory';

/** The products the agent works in, as `useWorkspace` lists them: the history names the product a ticket left triage to. */
export const PRODUCT = { id: 'p1', name: 'Portal de obras' } as Product;

/** Component specs run outside Nuxt: the auto-imported `useWorkspace` is a global here, with only what the ticket components read of it. */
export function stubWorkspace(products: readonly Product[] = [PRODUCT]): void {
  Object.assign(globalThis, { useWorkspace: () => ({ productList: ref([...products]) }) });
}

export const NOW = Date.parse('2026-10-08T12:00:00.000Z');

export const lookup = createLookup({
  defaultNewStatusId: 's-new',
  statuses: [
    { id: 's-new', name: 'Nuevo', category: 'NEW', archived: false, syncRole: null },
    { id: 's-prog', name: 'En progreso', category: 'OPEN', archived: false, syncRole: null },
  ],
  topics: [
    { id: 't1', name: 'Acceso', archived: false, productId: 'p', parentTopicId: null, depth: 1 },
    { id: 't2', name: 'Problema de Login', archived: false, productId: 'p', parentTopicId: 't1', depth: 2 },
  ],
  teams: [{ id: 'team1', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: ['a1', 'a2'], productId: 'p' }],
  agents: [
    { id: 'a1', displayName: 'Ada Agent', active: true },
    { id: 'a2', displayName: 'Bruno Baja', active: true },
  ],
  companies: [{ id: 'c1', name: 'Acme', domains: [] }, { id: 'c2', name: 'Globex', domains: [] }],
  tags: [
    { id: 'tg-churn', productId: 'p', name: 'Riesgo de churn', color: 'red', archived: false },
    { id: 'tg-vip', productId: 'p', name: 'VIP', color: null, archived: false },
    { id: 'tg-old', productId: 'p', name: 'Migración', color: null, archived: true },
  ],
});

export const ticket = (overrides: Partial<AgentTicketView> = {}): AgentTicketView => ({
  id: 'tk1',
  number: 'IBU-1042',
  productId: 'p',
  ownerTeamId: 'team1',
  priority: 'HIGH',
  source: 'WEB',
  statusId: 's-new',
  statusCategory: 'NEW',
  topicId: 't1',
  tagIds: [],
  bulletinId: null,
  groupId: null,
  aliasLabel: null,
  assigneeId: 'a1',
  subject: 'No puedo entrar al panel',
  originalSubject: 'No puedo entrar al panel',
  excerpt: 'Hola, desde ayer no puedo iniciar sesión',
  contact: { contactId: 'ct1', displayName: 'Jane Customer', companyId: 'c1' },
  createdAt: '2026-10-08T08:00:00.000Z',
  lastMessageAt: '2026-10-08T11:00:00.000Z',
  messageCount: 3,
  discard: null,
  satisfactionSurveySuppressed: false,
  workflowVersion: 2,
  viewer: 'AGENT',
  messages: [
    { id: 'm1', author: { type: 'CONTACT', id: 'ct1' }, visibility: 'PUBLIC', body: 'Hola, desde ayer no puedo iniciar sesión', bodyFormat: 'PLAIN', createdAt: '2026-10-08T08:00:00.000Z', reply: null, attachments: [], email: null },
    { id: 'm2', author: { type: 'AGENT', id: 'a1' }, visibility: 'INTERNAL', body: 'Pedir logs antes de escalar', bodyFormat: 'PLAIN', createdAt: '2026-10-08T09:00:00.000Z', reply: null, attachments: [], email: null },
    { id: 'm3', author: { type: 'AGENT', id: 'a2' }, visibility: 'PUBLIC', body: 'Hola Jane, estamos revisándolo.', bodyFormat: 'PLAIN', createdAt: '2026-10-08T10:00:00.000Z',
      reply: { status: 'SENT', sendAt: '2026-10-08T10:00:10.000Z', sentAt: '2026-10-08T10:00:10.000Z', failureReason: null, signature: null, waitingForChannelSince: null, bounceCode: null, deliveryDelayedAt: null }, attachments: [], email: null,
    },
  ],
  ...overrides,
});

/** What the API answers of a ticket whose personal data was erased (ADR-0191 §4): its figures stay, its messages are empty and its contact is nobody's. */
export const erasedTicket = (overrides: Partial<AgentTicketView> = {}): AgentTicketView =>
  ticket({
    subject: null,
    originalSubject: null,
    excerpt: '',
    statusCategory: 'SOLVED',
    erasedAt: '2026-10-07T15:00:00.000Z',
    contact: { contactId: '00000000-0000-7000-8000-000000000000', displayName: 'Erased person', companyId: null },
    messages: ticket().messages.map((message) => ({ ...message, body: '' })),
    ...overrides,
  });
