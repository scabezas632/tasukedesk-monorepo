import type { TicketSnapshot } from '../../src/ticketing/domain/ticket.js';

let sequence = 0;
const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();
const idOf = (n: number): string => `00000000-0000-7000-8000-${(0x7e0000000000 + n).toString(16).padStart(12, '0')}`;

/**
 * A ticket in triage (ADR-0018) as a store keeps it: no product, owner team or status, a `TRI-` number, an e-mail as its source. Nothing in the app opens one yet
 * (the mail intake of SP-4 will), so tests build the snapshot and save it through the repository. Ids and numbers are unique per process; `minutes` places its
 * creation (and last activity) after a fixed instant.
 */
export function aTriageTicket(override: Partial<TicketSnapshot> & { minutes?: number } = {}): TicketSnapshot {
  sequence += 1;
  const { minutes = sequence, ...rest } = override;
  const at = new Date(T0 + minutes * 60_000);
  return {
    id: idOf(sequence),
    version: 0,
    number: `TRI-${sequence}`,
    productId: null,
    ownerTeamId: null,
    assigneeId: null,
    state: { type: 'PENDING_TRIAGE' },
    priority: 'NORMAL',
    topicId: null,
    source: 'EMAIL',
    externalId: null,
    contactId: '00000000-0000-7000-8000-0000000000c9',
    contact: { companyId: null, displayName: 'Jane Doe', email: 'jane.canary@acme.example.com' },
    createdAt: at,
    firstResponseAt: null,
    lastMessageAt: at,
    statusChangedAt: at,
    retentionStartsAt: null,
    solvedAt: null,
    messageCount: 1,
    origin: null,
    subject: 'Which product is this?',
    originalSubject: 'Which product is this?',
    excerpt: 'I wrote to the general address',
    sla: null,
    resolutionCycle: 0,
    satisfactionSurveySuppressed: false,
    tagIds: [],
    bulletinId: null,
    groupId: null,
    aliasId: null,
    aliasLabel: null,
    systemContext: null,
    customFields: [],
    ...rest,
  };
}
