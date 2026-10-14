import type { AgentMe, Escalation } from '@tasuke/sdk';
import { createLookup } from '../../../utils/directory';

/** A product with its help desk (desk, level 1) and two specialist teams; Ada works the help desk, Tomás the technology team. */
export const lookup = createLookup({
  defaultNewStatusId: 's-new',
  statuses: [],
  topics: [],
  teams: [
    { id: 'desk', name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: ['ada'], productId: 'p' },
    { id: 'tech', name: 'Tecnología', level: 2, helpDesk: false, memberIds: ['tomas', 'sara'], productId: 'p' },
    { id: 'billing', name: 'Facturación', level: 3, helpDesk: false, memberIds: [], productId: 'p' },
  ],
  agents: [
    { id: 'ada', displayName: 'Ada Mesa', active: true },
    { id: 'tomas', displayName: 'Tomás Técnico', active: true },
    { id: 'sara', displayName: 'Sara Supervisora', active: true },
  ],
  companies: [],
});

const tenant = { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' };
export const helpDesk: AgentMe = { kind: 'AGENT', id: 'ada', displayName: 'Ada Mesa', active: true, platformAdmin: false, memberships: [{ productId: 'p', role: 'AGENT' }], teamIds: ['desk'], tenant };
export const specialist: AgentMe = { ...helpDesk, id: 'tomas', displayName: 'Tomás Técnico', teamIds: ['tech'] };
export const supervisor: AgentMe = { ...helpDesk, id: 'sara', displayName: 'Sara Supervisora', teamIds: ['tech'], memberships: [{ productId: 'p', role: 'SUPERVISOR' }] };

export const escalation = (overrides: Partial<Escalation> = {}): Escalation => ({
  id: 'e1',
  productId: 'p',
  ownerTeamId: 'desk',
  teamId: 'tech',
  ticketIds: ['tk1'],
  tickets: [{ id: 'tk1', number: 'IBU-7', subject: 'Exportar obras', excerpt: 'No puedo exportar las obras', priority: 'HIGH' }],
  state: 'PENDING',
  level: 2,
  redirectCount: 0,
  takerId: null,
  reason: 'Falla la exportación',
  summary: 'El cliente no puede exportar las obras desde ayer',
  openedAt: '2026-10-13T10:00:00.000Z',
  openedBy: 'ada',
  legStartedAt: '2026-10-13T10:00:00.000Z',
  legs: [{ teamId: 'tech', level: 2, reason: null, startedAt: '2026-10-13T10:00:00.000Z', takenAt: null, takenBy: null }],
  notes: [],
  informationRequests: [],
  closure: null,
  ...overrides,
});

export const question = { id: 'q1', question: '¿Qué versión usa?', askedAt: '2026-10-13T11:00:00.000Z', askedBy: 'tomas', answer: null, answeredAt: null, answeredBy: null };
