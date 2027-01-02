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
    expect(capabilitiesOf(me(), ticket())).toMatchObject({ subject: true, triage: true, note: true, split: true, transition: true, discard: false, restore: false });
  });

  it('does not offer the subject to someone outside the owner team, a supervisor included, who still triages and works the ticket', () => {
    const outsider = me({ teamIds: [OTHER_TEAM], memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] });
    expect(capabilitiesOf(outsider, ticket())).toMatchObject({ subject: false, triage: true, note: true, split: true, transition: true });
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
    expect(discarded).toMatchObject({ subject: false, triage: false, note: false, split: false, transition: false });
    expect(capabilitiesOf(me(), ticket({ statusCategory: 'CLOSED' }))).toMatchObject({ subject: false, triage: false, note: false, split: false, transition: false });
  });

  // ADR-0191 §4: the API refuses every change of it, the tags, the company and the restore included.
  it('offers nothing on a ticket whose personal data was erased, whoever looks', () => {
    const admin = me({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] });
    const discard = { reason: 'SPAM', discardedAt: '2026-10-01T00:00:00.000Z' };
    for (const state of [{}, { statusCategory: 'SOLVED' }, { statusCategory: 'NEW', discard }]) {
      const offered = capabilitiesOf(admin, ticket({ ...state, erasedAt: '2026-10-08T07:00:00.000Z' }));
      expect(Object.values(offered).filter(Boolean)).toEqual([]);
    }
    expect(assignTargets(admin, ticket({ erasedAt: '2026-10-08T07:00:00.000Z' }), createLookup({ agents: [{ id: 'me', displayName: 'Ada', active: true }] } as never))).toEqual([]);
  });

  // ADR-0191 §5: nobody changes it, whoever may read it included.
  it('offers nothing on a ticket whose data are frozen, whoever looks', () => {
    const admin = me({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] });
    for (const state of [{}, { statusCategory: 'SOLVED' }, { statusCategory: 'SOLVED', contentWithheld: true as const }]) {
      expect(Object.values(capabilitiesOf(admin, ticket({ ...state, frozenAt: '2026-10-08T07:00:00.000Z' }))).filter(Boolean)).toEqual([]);
    }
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
    // ADR-0147 §4: beside the original customer of an internal request it would change the company of the agent who opened it.
    expect(capabilitiesOf(admin, ticket({ source: 'INTERNAL', originCustomer: { displayName: 'Jane Customer', companyId: null, contactId: null } })).linkCompany).toBe(false);
    expect(capabilitiesOf(admin, ticket({ discard: { reason: 'SPAM', discardedAt: '2026-10-01T00:00:00.000Z' } })).linkCompany).toBe(true);
    expect(capabilitiesOf(me({ memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] }), ticket()).linkCompany).toBe(false);
    expect(capabilitiesOf(me({ memberships: [{ productId: 'other', role: 'PRODUCT_ADMIN' }] }), ticket()).linkCompany).toBe(false);
    expect(capabilitiesOf(me({ platformAdmin: true, memberships: [] }), ticket()).linkCompany).toBe(false);
  });

  it('offers to move a ticket that can be changed, to anyone who works it (the API weighs the conditions of the edge)', () => {
    expect(capabilitiesOf(me({ teamIds: [OTHER_TEAM], memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] }), ticket()).transition).toBe(true);
  });
});

// ADR-0063 §1-§3, §6: an agent of the product outside the owner team reads the ticket and changes its topic, priority and assignee, nothing else.
describe('the tags of a ticket (ADR-0091 §2)', () => {
  it('are changed by every agent who sees the ticket, as its topic, and also on a closed or discarded one', () => {
    for (const facts of [ticket(), ticket({ productAccess: true }), ticket({ escalationAccess: true }), ticket({ statusCategory: 'CLOSED' }), ticket({ discard: { reason: 'SPAM', discardedAt: '2026-10-01T00:00:00.000Z' } })]) {
      expect(capabilitiesOf(me(), facts).tags).toBe(true);
    }
  });

  it('are created from the ticket by the administrator of its product only (ADR-0091 §1)', () => {
    expect(capabilitiesOf(me({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] }), ticket({ statusCategory: 'CLOSED' })).createTag).toBe(true);
    expect(capabilitiesOf(me({ memberships: [{ productId: PRODUCT, role: 'SUPERVISOR' }] }), ticket()).createTag).toBe(false);
    expect(capabilitiesOf(me({ memberships: [{ productId: 'other', role: 'PRODUCT_ADMIN' }] }), ticket()).createTag).toBe(false);
  });
});

describe('a ticket read by an agent of its product (ADR-0063)', () => {
  const colleague = me({ teamIds: [OTHER_TEAM] });
  const read = ticket({ productAccess: true as const });

  it('offers the topic, the priority, the assignee and the tags (ADR-0091 §2), and nothing else', () => {
    const offered = capabilitiesOf(colleague, read);
    expect(offered.triage).toBe(true);
    expect(Object.entries(offered).filter(([, value]) => value).map(([key]) => key)).toEqual(['triage', 'tags']);
  });

  it('offers no triage on a ticket that is closed or discarded', () => {
    expect(capabilitiesOf(colleague, { ...read, statusCategory: 'CLOSED' }).triage).toBe(false);
    expect(capabilitiesOf(colleague, { ...read, discard: { reason: 'SPAM', discardedAt: '2026-10-01T00:00:00.000Z' } }).triage).toBe(false);
  });
});

// ADR-0121 §3, §5: a viewer reads the whole ticket and writes nothing of it; the API marks the view (`readOnlyAccess`, next to `productAccess`).
describe('a ticket read by a viewer of its product (ADR-0121)', () => {
  const viewer = me({ teamIds: [], memberships: [{ productId: PRODUCT, role: 'VIEWER' }] });
  const read = ticket({ productAccess: true as const, readOnlyAccess: true as const });

  it('offers nothing, the triage and the tags included, whatever the state of the ticket', () => {
    for (const facts of [read, { ...read, statusCategory: 'NEW' }, { ...read, statusCategory: 'CLOSED' }, { ...read, discard: { reason: 'SPAM', discardedAt: '2026-10-01T00:00:00.000Z' } }]) {
      expect(Object.entries(capabilitiesOf(viewer, facts)).filter(([, value]) => value)).toEqual([]);
    }
  });

  it('offers nothing even to somebody the view says reads only, whatever else they hold', () => {
    const admin = me({ memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] });
    expect(Object.entries(capabilitiesOf(admin, ticket({ readOnlyAccess: true as const }))).filter(([, value]) => value)).toEqual([]);
  });

  it('gives the ticket to nobody', () => {
    const agents = [{ id: 'bruno', displayName: 'Bruno', active: true, assignable: true }];
    expect(assignTargets(viewer, read, createLookup({ defaultNewStatusId: '', statuses: [], topics: [], teams: [], agents, companies: [] }))).toEqual([]);
  });
});

// ADR-0063 §7: the current assignee outside the owner team works the ticket (notes, attachments, moves, split), and never replies, rewrites the subject or discards.
describe('a ticket worked by its assignee outside the owner team (ADR-0063 §7)', () => {
  const assignee = me({ teamIds: [OTHER_TEAM] });
  const assigned = ticket({ assigneeId: 'me', statusCategory: 'NEW', assigneeAccess: true as const });

  it('offers the triage, the notes, the moves and the split, and never the reply, the subject, the discard or the escalation', () => {
    expect(capabilitiesOf(assignee, assigned)).toMatchObject({ triage: true, note: true, split: true, transition: true, reply: false, replyLocked: false, subject: false, discard: false, restore: false, escalate: false, linkCompany: false });
  });

  it('works it too when they are a specialist who also sees it through an escalation', () => {
    expect(capabilitiesOf(assignee, { ...assigned, escalationAccess: true as const })).toMatchObject({ triage: true, note: true, split: true, transition: true, reply: false, subject: false });
  });
});

describe('a ticket seen through an escalation (ADR-0055 §6)', () => {
  const specialist = me({ teamIds: [OTHER_TEAM] });
  const escalated = ticket({ escalationAccess: true as const });

  it('offers the triage only (ADR-0063 §1): a specialist has a role in the product, so they change the topic, the priority and the assignee', () => {
    expect(capabilitiesOf(specialist, escalated)).toEqual({ subject: false, triage: true, tags: true, createTag: false, reply: false, replyLocked: false, note: false, split: false, transition: false, discard: false, restore: false, escalate: false, linkCompany: false, surveySuppress: false });
  });

  it('offers no triage once the ticket is discarded or closed', () => {
    expect(capabilitiesOf(specialist, { ...escalated, statusCategory: 'CLOSED' }).triage).toBe(false);
    expect(capabilitiesOf(specialist, { ...escalated, discard: { reason: 'SPAM', discardedAt: '2026-10-01T00:00:00.000Z' } }).triage).toBe(false);
  });

  it('is only read even by an administrator of the product, who sees it through the escalation', () => {
    expect(capabilitiesOf(me({ teamIds: [OTHER_TEAM], memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }] }), escalated).linkCompany).toBe(false);
  });

  it('gives it to any active agent of the product, the specialist included', () => {
    const agents = [{ id: 'me', displayName: 'Ada', active: true }, { id: 'bruno', displayName: 'Bruno', active: true }];
    expect(assignTargets(specialist, escalated, createLookup({ defaultNewStatusId: '', statuses: [], topics: [], teams: [], agents, companies: [] })).map((agent) => agent.id)).toEqual(['me', 'bruno']);
  });
});

describe('who a ticket can be given to (ADR-0063 §3)', () => {
  const lookup = createLookup({
    defaultNewStatusId: 's',
    statuses: [],
    topics: [],
    teams: [{ id: TEAM, name: 'Mesa de ayuda', level: 1, helpDesk: true, memberIds: ['me', 'bruno', 'gone'], productId: PRODUCT }],
    agents: [
      { id: 'me', displayName: 'Ada', active: true },
      { id: 'bruno', displayName: 'Bruno', active: true },
      { id: 'carla', displayName: 'Carla', active: true },
      { id: 'gone', displayName: 'Gone', active: false },
    ],
    companies: [],
  });
  const ids = (agents: readonly { id: string }[]): string[] => agents.map((agent) => agent.id);

  it('is every active agent of the product, the agent included, whatever team they are in', () => {
    expect(ids(assignTargets(me(), ticket(), lookup))).toEqual(['me', 'bruno', 'carla']);
    expect(ids(assignTargets(me(), ticket({ assigneeId: 'bruno' }), lookup))).toEqual(['me', 'bruno', 'carla']);
  });

  it('is the same for an agent of the product outside the owner team, who may reassign it', () => {
    expect(ids(assignTargets(me({ teamIds: [OTHER_TEAM] }), ticket({ productAccess: true as const, assigneeId: 'bruno' }), lookup))).toEqual(['me', 'bruno', 'carla']);
  });

  it('keeps a deactivated current assignee, marked inactive, so the choice still says who has it', () => {
    expect(assignTargets(me(), ticket({ assigneeId: 'gone' }), lookup)).toEqual([
      { id: 'me', displayName: 'Ada', active: true },
      { id: 'bruno', displayName: 'Bruno', active: true },
      { id: 'carla', displayName: 'Carla', active: true },
      { id: 'gone', displayName: 'Gone', active: false },
    ]);
  });

  // ADR-0134 §3: the logged-in agent first, then the rest by name; the inactive current assignee still closes the list.
  it('puts the logged-in agent first, then the others by name, and still ends with an inactive current assignee', () => {
    const shuffled = createLookup({
      defaultNewStatusId: 's',
      statuses: [],
      topics: [],
      teams: [],
      agents: [
        { id: 'carla', displayName: 'Carla', active: true },
        { id: 'me', displayName: 'Zoe', active: true },
        { id: 'bruno', displayName: 'Bruno', active: true },
        { id: 'gone', displayName: 'Abel', active: false },
      ],
      companies: [],
    });
    expect(ids(assignTargets(me(), ticket(), shuffled))).toEqual(['me', 'bruno', 'carla']);
    expect(ids(assignTargets(me(), ticket({ assigneeId: 'gone' }), shuffled))).toEqual(['me', 'bruno', 'carla', 'gone']);
  });

  // ADR-0121 §4: a viewer is listed in the directory (the history names them) but never assignable; an agent the API does not mark is, as before the mark existed.
  it('leaves out who the directory marks as not assignable, a viewer of the product', () => {
    const withViewer = createLookup({
      defaultNewStatusId: 's',
      statuses: [],
      topics: [],
      teams: [],
      agents: [
        { id: 'me', displayName: 'Ada', active: true, assignable: true },
        { id: 'bruno', displayName: 'Bruno', active: true },
        { id: 'vera', displayName: 'Vera', active: true, assignable: false },
      ],
      companies: [],
    });
    expect(ids(assignTargets(me(), ticket(), withViewer))).toEqual(['me', 'bruno']);
  });

  it('offers no one on a ticket that cannot be changed', () => {
    expect(assignTargets(me(), ticket({ statusCategory: 'CLOSED' }), lookup)).toEqual([]);
    expect(assignTargets(me(), ticket({ discard: { reason: 'SPAM', discardedAt: '2026-10-01T00:00:00.000Z' } }), lookup)).toEqual([]);
  });
});
