import type { TicketDependency } from '@tasuke/sdk';

/** A request of IBU-1042 to TI, waiting on this side, whose interlocutor is Ada (`a1`, the assignee of the origin ticket). */
export const dependency = (overrides: Partial<TicketDependency> = {}): TicketDependency => ({
  ticketId: 'dep1',
  number: 'TI-4',
  productId: 'ti',
  productName: 'TI',
  subject: 'VPN caída',
  statusId: 'ti-wait',
  statusCategory: 'WAITING_CUSTOMER',
  discarded: false,
  openedBy: 'a2',
  openedAt: '2026-10-08T10:00:00.000Z',
  resolvedAt: null,
  interlocutor: { agentId: 'a1', displayName: 'Ada Agent' },
  canReply: true,
  messages: [
    { id: 'dm1', author: { kind: 'REQUESTER', agentId: 'a2', displayName: 'Bruno Baja' }, body: 'La VPN no conecta desde la oficina.', bodyFormat: 'PLAIN', createdAt: '2026-10-08T10:00:00.000Z', attachments: [] },
    { id: 'dm2', author: { kind: 'PRODUCT', agentId: null, displayName: 'TI' }, body: '¿Desde qué red se conectan?', bodyFormat: 'PLAIN', createdAt: '2026-10-08T11:00:00.000Z', attachments: [] },
  ],
  earlierMessagesOmitted: false,
  ...overrides,
});

/** What an agent who cannot read the dependent ticket gets: its number and product alone (ADR-0110 §4). */
export const unreadable = (overrides: Partial<TicketDependency> = {}): TicketDependency =>
  dependency({ ticketId: 'dep2', number: 'TI-9', subject: null, statusId: null, statusCategory: null, canReply: false, messages: [], ...overrides });
