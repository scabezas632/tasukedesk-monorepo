import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seededRandom } from '../random.js';
import { runSeed } from '../seed.js';
import { SEED_TIME_ZONE } from '../seed-config.js';
import type { SeedResult } from '../seed.js';
import { Sessions } from '../session.js';
import { startStack } from './stack.js';
import type { Stack } from './stack.js';

/**
 * The seed against a real API, identity provider and MongoDB, at a small volume: one product, 12 tickets. It asserts what the API reports,
 * not what the seed says it did. Takes a minute (it starts the stack): it is `pnpm test:e2e`, not `pnpm test`.
 */
describe('the dev seed against a real stack', () => {
  let stack: Stack;
  let sessions: Sessions;
  let first: SeedResult;
  const options = () => ({ api: stack.api, idp: stack.idp, provider: 'dev-idp', adminSubject: stack.adminSubject, adminEmail: stack.adminEmail, tickets: 12, products: 1 });

  beforeAll(async () => {
    stack = await startStack();
    sessions = new Sessions({ api: stack.api, idp: stack.idp });
    first = await runSeed(options(), seededRandom(11), () => undefined);
  });
  afterAll(async () => {
    await stack.stop();
  });

  it('creates the configuration of a product and its people', async () => {
    const world = first.products[0]!;
    const tally = first.tally;
    expect(tally.count('products')).toBe(1);
    expect(tally.count('teams')).toBeGreaterThanOrEqual(2);
    expect(tally.count('topics')).toBe(world.blueprint.topics.length + world.blueprint.subtopics.length);
    expect(tally.count('workflowVersions')).toBe(1);
    expect(tally.count('agents')).toBe(5); // platform admin + AGENT x2 + SUPERVISOR + PRODUCT_ADMIN
    expect(tally.count('companies')).toBeGreaterThanOrEqual(5);
    expect(tally.count('apiKeys')).toBe(2);

    const owner = first.signIn.find((e) => e.role === 'PRODUCT_ADMIN' && e.product === world.identity.prefix)!;
    const productAdmin = await sessions.signIn({ subject: owner.subject, email: owner.email });
    // ADR-0042: two levels of topics, each subtopic under its main topic.
    const topics = (await productAdmin.topicsList(world.productId, { limit: 100 })).items;
    expect(topics.filter((topic) => topic.depth === 2)).toHaveLength(world.blueprint.subtopics.length);
    for (const subtopic of topics.filter((topic) => topic.depth === 2)) expect(topics.find((topic) => topic.id === subtopic.parentTopicId)?.depth).toBe(1);
    const workflows = await productAdmin.workflowsList(world.productId);
    expect(workflows.items.map((v) => v.number).sort()).toEqual([1, 2]);
    // ADR-0058 §8: the product is born with its SLA on, the defaults in the zone the seed chose.
    expect(await productAdmin.productsSla(world.productId)).toMatchObject({ enabled: true, calendar: { timeZone: SEED_TIME_ZONE } });
    const keys = await (await sessions.signIn({ subject: stack.adminSubject, email: stack.adminEmail })).apiKeysList({ productId: world.productId });
    expect(keys.items).toHaveLength(2);
    expect(tally.skipped, 'steps the API refused').toEqual([]);
  });

  it('lets every seeded agent sign in by subject, with the role it was given', async () => {
    const world = first.products[0]!;
    const roles: string[] = [];
    for (const entry of first.signIn.filter((e) => e.product === world.identity.prefix)) {
      const client = await sessions.signIn({ subject: entry.subject, email: entry.email });
      const me = await client.meGet();
      if (me.kind !== 'AGENT') throw new Error('expected an agent');
      roles.push(...me.memberships.map((m) => m.role));
    }
    expect(roles.sort()).toEqual(['AGENT', 'AGENT', 'PRODUCT_ADMIN', 'SUPERVISOR']);
    const platform = first.signIn.find((e) => e.role === 'PLATFORM_ADMIN')!;
    const me = await (await sessions.signIn({ subject: platform.subject, email: platform.email })).meGet();
    expect(me.kind === 'AGENT' && me.platformAdmin).toBe(true);
  });

  it('opens the tickets and spreads them over every status category and priority', async () => {
    const world = first.products[0]!;
    const supervisor = first.signIn.find((e) => e.role === 'SUPERVISOR' && e.product === world.identity.prefix)!;
    const client = await sessions.signIn({ subject: supervisor.subject, email: supervisor.email });
    const everything = await client.ticketsList({ productId: world.productId, limit: 100 });
    expect(everything.items.length).toBeGreaterThanOrEqual(12 - first.tally.count('discarded') + first.tally.count('restored'));
    for (const statusCategory of ['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'] as const) {
      const page = await client.ticketsList({ productId: world.productId, statusCategory: [statusCategory], limit: 100 });
      expect(page.items.length, statusCategory).toBeGreaterThan(0);
    }
    expect(new Set(everything.items.map((t) => t.priority))).toEqual(new Set(['LOW', 'NORMAL', 'HIGH', 'URGENT']));
    expect(everything.items.some((t) => t.assigneeId !== null)).toBe(true);
    expect(first.tally.count('discarded')).toBe(4);
    expect(first.tally.count('restored')).toBe(1);
    expect(first.tally.count('internalNotes')).toBeGreaterThan(0);
    expect(first.tally.count('priorityChanges')).toBeGreaterThan(0);
    expect(first.tally.count('reassignments')).toBeGreaterThan(0);
    expect(first.tally.count('companyLinks')).toBeGreaterThan(0);
    expect(first.tally.count('splits')).toBe(1);
  });

  it('escalates tickets to the specialist teams, leaving escalations in every state (ADR-0055, ADR-0056)', async () => {
    const world = first.products[0]!;
    const [deskOne, deskTwo, supervisorRef, productAdmin] = world.agents;
    const supervisor = await sessions.signIn(supervisorRef!);
    const byState = new Map<string, { id: string; redirectCount: number }[]>();
    for (const state of ['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED'] as const) {
      const rows = [];
      for (const teamId of world.specialistTeamIds) rows.push(...(await supervisor.escalationsList({ teamId, state, limit: 100 })).items);
      expect(rows.length, state).toBeGreaterThan(0);
      byState.set(state, rows);
    }
    expect(byState.get('PENDING')!.some((row) => row.redirectCount === 1)).toBe(true);

    const details = await Promise.all([...byState.values()].flat().map((row) => supervisor.escalationsGet(row.id)));
    expect(details.some((escalation) => escalation.informationRequests.some((request) => request.answer !== null))).toBe(true);
    const authors = new Set(details.flatMap((escalation) => escalation.notes.map((note) => note.authorId)));
    expect(authors.has(productAdmin!.id)).toBe(true);
    expect([deskOne!.id, deskTwo!.id].some((id) => authors.has(id))).toBe(true);

    // «Mis derivaciones»: each help desk agent sees open escalations of tickets assigned to them, and more of the whole help desk.
    for (const desk of [deskOne!, deskTwo!]) {
      const client = await sessions.signIn(desk);
      const assigned = (await client.myEscalationsList({ scope: 'assigned', limit: 100 })).items;
      const team = (await client.myEscalationsList({ scope: 'all', limit: 100 })).items;
      expect(assigned.length, desk.subject).toBeGreaterThan(0);
      expect(team.length, desk.subject).toBeGreaterThan(assigned.length);
    }
    expect(first.tally.count('escalations')).toBe(7);
  });

  it('can run again: a second batch adds a new product and tickets without failing on the first', async () => {
    const second = await runSeed(options(), seededRandom(12), () => undefined);
    expect(second.tag).not.toBe(first.tag);
    expect(second.products[0]!.productId).not.toBe(first.products[0]!.productId);
    expect(second.products[0]!.identity.prefix).not.toBe(first.products[0]!.identity.prefix);
    const admin = await sessions.signIn({ subject: stack.adminSubject, email: stack.adminEmail });
    expect((await admin.productsList({ limit: 100 })).items).toHaveLength(2);
  });
});
