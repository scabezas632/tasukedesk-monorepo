import { describe, expect, it } from 'vitest';
import { assignTargets, capabilitiesOf } from '../ticket-capabilities';
import { createLookup } from '../directory';
import type { AgentMe } from '@tasuke/sdk';

const PRODUCT = 'p1';
const TEAM = 'team-help';
const OTHER_TEAM = 'team-tech';
const me = (overrides: Partial<AgentMe> = {}): AgentMe => ({ kind: 'AGENT', id: 'me', displayName: 'Ada', active: true, platformAdmin: false, memberships: [{ productId: PRODUCT, role: 'AGENT' }], teamIds: [TEAM], tenant: { id: '00000000-0000-7000-a000-000000000001', slug: 'default', name: 'Default organization' }, ...overrides });
const ticket = (overrides: Record<string, unknown> = {}) => ({ productId: PRODUCT, ownerTeamId: TEAM, assigneeId: null as string | null, statusCategory: 'OPEN' as const, discard: null, ...overrides });

describe('what the panel offers on a ticket', () => {
  it('lets a member of the owner team work the ticket', () => {
    expect(capabilitiesOf(me(), ticket())).toMatchObject({ edit: true, note: true, split: true, discard: false, restore: false });
  });

  it('does not offer the help desk edits to someone outside the owner team, a supervisor included', () => {
    const outsider = me({ teamIds: [OTHER_TEAM], memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] });
    expect(capabilitiesOf(outsider, ticket())).toMatchObject({ edit: false, note: true, split: true });
  });

  it('offers to discard a new ticket and to restore a discarded one, to the owner team only', () => {
    expect(capabilitiesOf(me(), ticket({ statusCategory: 'NEW' })).discard).toBe(true);
    expect(capabilitiesOf(me(), ticket({ statusCategory: 'OPEN' })).discard).toBe(false);
    const discarded = ticket({ statusCategory: 'NEW', discard: { reason: 'SPAM', discardedAt: '2026-10-01T00:00:00.000Z' } });
    expect(capabilitiesOf(me(), discarded)).toMatchObject({ discard: false, restore: true });
    expect(capabilitiesOf(me({ teamIds: [OTHER_TEAM] }), discarded).restore).toBe(false);
  });

  it('offers nothing that changes a ticket that is discarded or closed, notes and splits included: the API refuses them', () => {
    const discarded = capabilitiesOf(me(), ticket({ discard: { reason: 'SPAM', discardedAt: '2026-10-01T00:00:00.000Z' } }));
    expect(discarded).toMatchObject({ edit: false, note: false, split: false, transition: false });
    expect(capabilitiesOf(me(), ticket({ statusCategory: 'CLOSED' }))).toMatchObject({ edit: false, note: false, split: false, transition: false });
  });

  it('offers the reply to the customer to the owner team only, never on a closed or discarded ticket (golden rule 1)', () => {
    expect(capabilitiesOf(me(), ticket()).reply).toBe(true);
    expect(capabilitiesOf({ ...me(), teamIds: [] }, ticket()).reply).toBe(false);
    expect(capabilitiesOf(me(), ticket({ statusCategory: 'CLOSED' })).reply).toBe(false);
    expect(capabilitiesOf(me(), ticket({ statusCategory: 'SOLVED' })).reply).toBe(true);
  });

  it('locks the reply to the customer of a ticket of a READ_ONLY mailbox, and keeps the notes (decision of 2026-10-12)', () => {
    const shadow = capabilitiesOf(me(), ticket({ mailboxReadOnly: true }));
    expect(shadow.reply).toBe(false);
    expect(shadow.replyLocked).toBe(true);
    expect(shadow.note).toBe(true);
    expect(capabilitiesOf(me(), ticket()).replyLocked).toBe(false);
    expect(capabilitiesOf({ ...me(), teamIds: [] }, ticket({ mailboxReadOnly: true })).replyLocked).toBe(false); // not theirs to reply anyway
  });

  it('offers to link the customer to a company to the administrator of the ticket\'s product only, whatever the state of the ticket', () => {
    const admin = me({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] });
    expect(capabilitiesOf(admin, ticket()).linkCompany).toBe(true);
    expect(capabilitiesOf(admin, ticket({ statusCategory: 'CLOSED' })).linkCompany).toBe(true);
    expect(capabilitiesOf(admin, ticket({ discard: { reason: 'SPAM', discardedAt: '2026-10-01T00:00:00.000Z' } })).linkCompany).toBe(true);
    expect(capabilitiesOf(me({ memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] }), ticket()).linkCompany).toBe(false);
    expect(capabilitiesOf(me({ memberships: [{ productId: 'other', role: 'PRODUCT_ADMIN' }] }), ticket()).linkCompany).toBe(false);
    expect(capabilitiesOf(me({ platformAdmin: true, memberships: [] }), ticket()).linkCompany).toBe(false);
  });

  it('offers to move a ticket that can be changed, to anyone who sees it (the API weighs the conditions of the edge)', () => {
    expect(capabilitiesOf(me({ teamIds: [OTHER_TEAM] }), ticket()).transition).toBe(true);
  });
});

describe('a ticket seen through an escalation (ADR-0055 §6)', () => {
  const specialist = me({ teamIds: [OTHER_TEAM] });
  const escalated = ticket({ escalationAccess: true as const });

  it('is only read: no reply, no note, no move, no edit, no split', () => {
    expect(Object.values(capabilitiesOf(specialist, escalated))).not.toContain(true);
  });

  it('is only read even by an administrator of the product, who sees it through the escalation', () => {
    expect(capabilitiesOf(me({ teamIds: [OTHER_TEAM], memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] }), escalated).linkCompany).toBe(false);
  });

  it('gives it to nobody', () => {
    expect(assignTargets(specialist, escalated, createLookup({ defaultNewStatusId: '', statuses: [], topics: [], teams: [], agents: [], companies: [] }))).toEqual([]);
  });
});

describe('who a ticket can be given to', () => {
  const lookup = createLookup({
    defaultNewStatusId: 's',
    statuses: [],
    topics: [],
    teams: [{ id: TEAM, name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: ['me', 'bruno', 'gone'], productId: PRODUCT }],
    agents: [
      { id: 'me', displayName: 'Ada', active: true },
      { id: 'bruno', displayName: 'Bruno', active: true },
      { id: 'gone', displayName: 'Gone', active: false },
    ],
    companies: [],
  });

  it('lets a member of the owner team take a ticket nobody has, or their own', () => {
    expect(assignTargets(me(), ticket(), lookup).map((a) => a.id)).toEqual(['me']);
    expect(assignTargets(me(), ticket({ assigneeId: 'me' }), lookup).map((a) => a.id)).toEqual(['me']);
  });

  it('does not let them take a ticket somebody else has, or give it to someone else', () => {
    expect(assignTargets(me(), ticket({ assigneeId: 'bruno' }), lookup)).toEqual([]);
  });

  it('lets a supervisor give it to any active member of the owner team', () => {
    const supervisor = me({ memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] });
    expect(assignTargets(supervisor, ticket({ assigneeId: 'bruno' }), lookup).map((a) => a.id)).toEqual(['me', 'bruno']);
  });

  it('offers no one on a ticket that cannot be changed', () => {
    expect(assignTargets(me(), ticket({ statusCategory: 'CLOSED' }), lookup)).toEqual([]);
    expect(assignTargets(me({ teamIds: [OTHER_TEAM] }), ticket(), lookup)).toEqual([]);
  });
});
