import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../../test/fakes/fake-id-generator.js';
import { expectOk } from '../../../../../test/support/result.js';
import type { ActorRef, ProductMembership, ProductRole } from '../../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../../shared/kernel/domain-context.js';
import type { TicketListCriteria, TicketListReader, TicketListRow, TicketVisibilityScope } from '../../../application/ports/ticket-list.reader.js';
import { TicketAccessPolicy } from '../../../application/ticket-access.policy.js';
import { Ticket } from '../../../domain/ticket.js';
import type { TicketSnapshot } from '../../../domain/ticket.js';
import { TicketNumber } from '../../../domain/ticket-number.js';
import { PRIORITY_RANK } from '../../../domain/ticket-vocabulary.js';
import type { SlaClockSnapshot, SlaClockState } from '../../../domain/sla-clock.js';
import { NO_SLA_DUE, slaDueKeyOf } from '../../../domain/ticket-sla.js';
import type { TicketSlaSnapshot } from '../../../domain/ticket-sla.js';
import type { TicketRepository } from '../../../domain/ticket.repository.js';
import { inTenant, OTHER_TENANT_ID, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';

export interface TicketListReaderWorld {
  readonly reader: TicketListReader;
  readonly tickets: TicketRepository;
  reset(): Promise<void>;
  /** ADR-0091 §4: sets the read field `companyTagIds` of a stored ticket, as its keeper (`RefreshTicketCompanyTags`) would; no use case of the ticket writes it. */
  setCompanyTagIds(ticketId: string, tagIds: readonly string[]): Promise<void>;
}

export const PRODUCT_A = '00000000-0000-7000-8000-0000000000aa';
export const PRODUCT_B = '00000000-0000-7000-8000-0000000000bb';
export const TEAM_1 = '00000000-0000-7000-8000-0000000000b1';
export const TEAM_2 = '00000000-0000-7000-8000-0000000000b2';
export const TEAM_3 = '00000000-0000-7000-8000-0000000000b3';
export const STATUS_NEW = '00000000-0000-7000-8000-0000000000c1';
export const STATUS_OPEN = '00000000-0000-7000-8000-0000000000c2';
export const CONTACT = '00000000-0000-7000-8000-0000000000c9';
export const ADA = '00000000-0000-7000-8000-0000000000e1';
export const GRACE = '00000000-0000-7000-8000-0000000000e2';
const SECRET_EMAIL = 'jane.canary@acme.example.com';

const T0 = new Date('2026-06-01T12:00:00.000Z').getTime();
const noScope: TicketVisibilityScope = { wholeProductIds: [], memberProductIds: [], teamIds: [] };
/** What the actor of the tests may see: the real policy decides, so the contract tests the scope the app builds. */
const policy = new TicketAccessPolicy();
const agent = (memberships: readonly ProductMembership[], teamIds: readonly string[]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships, teamIds });
const role = (productId: string, r: ProductRole): ProductMembership => ({ productId, role: r });
const scopeOf = (actor: ActorRef): TicketVisibilityScope => policy.listScopeOf(actor) ?? noScope;
/**
 * A scope that sees whole only the products the agent supervises, and the others by the OWNER team: the team branch of the port (ADR-0025), which the policy no
 * longer builds since ADR-0063 (it sees every product of the agent whole) but the readers still state. The tests of that branch use it, so the readers keep it exact.
 */
const teamScopeOf = (actor: ActorRef): TicketVisibilityScope => {
  const scope = scopeOf(actor);
  return actor.type !== 'AGENT' ? scope : { ...scope, wholeProductIds: actor.memberships.filter((m) => m.role !== 'AGENT').map((m) => m.productId) };
};

/** The suite both the in-memory and the Mongo list reader must pass (tdd-workflow, contract tests). */
export function ticketListReaderContract(make: () => Promise<TicketListReaderWorld>): void {
  let world: TicketListReaderWorld;
  let sequence = 0;
  const ids = new FakeIdGenerator();
  const ctx = new DefaultDomainContextFactory(new FakeClock(), ids).create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  beforeEach(async () => {
    world = await make();
    await world.reset();
  });

  /** Stores a product ticket (in NEW by default) created `minutes` after T0, with whatever the test overrides. Answers its id. */
  const seed = async (override: Partial<TicketSnapshot> & { minutes?: number; id?: string } = {}): Promise<string> => {
    sequence += 1;
    const { minutes = sequence, ...rest } = override;
    const opened = expectOk(
      Ticket.open(
        {
          number: expectOk(TicketNumber.of('IBU', sequence)),
          productId: PRODUCT_A,
          ownerTeamId: TEAM_1,
          statusId: STATUS_NEW,
          workflowVersion: 1,
          source: 'API',
          contactId: CONTACT,
          contact: { displayName: 'Jane Doe', email: SECRET_EMAIL, companyId: null },
          firstMessageId: ctx.nextId(),
          firstMessageBody: 'My invoice is wrong',
        },
        ctx,
      ),
    );
    const snapshot: TicketSnapshot = { ...opened.toSnapshot(), version: 0, createdAt: new Date(T0 + minutes * 60_000), lastMessageAt: new Date(T0 + minutes * 60_000), ...rest };
    expectOk(await world.tickets.save(Ticket.fromSnapshot(snapshot)));
    return snapshot.id;
  };
  const page = async (criteria: Partial<TicketListCriteria> & { actor?: ActorRef } = {}): Promise<string[]> => {
    const { actor = agent([role(PRODUCT_A, 'SUPERVISOR')], []), ...rest } = criteria;
    return (await world.reader.page({ scope: scopeOf(actor), limit: 50, ...rest })).map((row) => row.id);
  };

  describe('TicketListReader contract', () => {
    it('answers the tickets newest first, with the facts of each and the requester without an address', async () => {
      const [first, second] = [await seed({ minutes: 1, topicId: null, assigneeId: ADA, subject: 'Factura duplicada' }), await seed({ minutes: 2, priority: 'HIGH' })];
      const rows = await world.reader.page({ scope: scopeOf(agent([role(PRODUCT_A, 'SUPERVISOR')], [])), limit: 10 });
      expect(rows.map((r) => r.id)).toEqual([second, first]);
      expect(rows[1]).toEqual({
        id: first,
        number: expect.stringMatching(/^IBU-\d+$/),
        productId: PRODUCT_A,
        ownerTeamId: TEAM_1,
        assigneeId: ADA,
        statusId: STATUS_NEW,
        statusCategory: 'NEW',
        priority: 'NORMAL',
        topicId: null,
        source: 'API',
        contact: { contactId: CONTACT, displayName: 'Jane Doe', companyId: null },
        createdAt: new Date(T0 + 60_000),
        lastMessageAt: new Date(T0 + 60_000),
        messageCount: 1,
        subject: 'Factura duplicada', // ADR-0039: what the ticket is about, for the inbox
        excerpt: 'My invoice is wrong',
        discard: null,
        sla: null,
        workflowVersion: 1, // ADR-0064 §5: the version of the workflow the ticket is in, for the board to read its edges
        tagIds: [], // ADR-0091 §4: the ticket's own tags
        companyTagIds: [], // and, apart, its company's (a ticket stored before them has none)
      });
      expect(rows[0]).toMatchObject({ id: second, subject: null, excerpt: 'My invoice is wrong' });
      expect(JSON.stringify(rows)).not.toContain(SECRET_EMAIL);
    });

    describe('what the scope lets through (ADR-0017, ADR-0025): applied in the query, never after it', () => {
      beforeEach(async () => {
        for (const [product, team] of [[PRODUCT_A, TEAM_1], [PRODUCT_A, TEAM_2], [PRODUCT_B, TEAM_1], [PRODUCT_B, TEAM_3]] as const) await seed({ productId: product, ownerTeamId: team });
      });
      const sees = async (actor: ActorRef, scopeFor: (actor: ActorRef) => TicketVisibilityScope = teamScopeOf): Promise<string[]> =>
        (await world.reader.page({ scope: scopeFor(actor), limit: 50 })).map((r) => `${r.productId === PRODUCT_A ? 'A' : 'B'}${r.ownerTeamId.slice(-1)}`).sort();

      // ADR-0063 §1: the scope the policy builds sees every ticket of every product where the agent has a role, whatever the team.
      it('shows an agent, through the scope of the policy, every team of the products where they have a role, and nothing of another product', async () => {
        expect(await sees(agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]), scopeOf)).toEqual(['A1', 'A2']);
        expect(await sees(agent([role(PRODUCT_B, 'AGENT')], []), scopeOf)).toEqual(['B1', 'B3']);
        expect(await sees(agent([], [TEAM_1]), scopeOf)).toEqual([]);
      });

      it('shows a SUPERVISOR every team of the products they supervise, and nothing of another product', async () => {
        expect(await sees(agent([role(PRODUCT_A, 'SUPERVISOR')], []))).toEqual(['A1', 'A2']);
        expect(await sees(agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'PRODUCT_ADMIN')], []))).toEqual(['A1', 'A2', 'B1', 'B3']);
      });

      it('shows an AGENT the tickets of their own teams in the products where they have a role', async () => {
        expect(await sees(agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]))).toEqual(['A1']);
        expect(await sees(agent([role(PRODUCT_A, 'AGENT'), role(PRODUCT_B, 'AGENT')], [TEAM_1]))).toEqual(['A1', 'B1']);
        expect(await sees(agent([role(PRODUCT_A, 'AGENT')], [TEAM_1, TEAM_2]))).toEqual(['A1', 'A2']);
      });

      it('mixes the two: supervisor in one product, agent of a team in another', async () => {
        expect(await sees(agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'AGENT')], [TEAM_3]))).toEqual(['A1', 'A2', 'B3']);
      });

      it('shows nothing to a member of a team who has no role in its product, to a platform admin without a membership, and to a scope that is empty', async () => {
        expect(await sees(agent([], [TEAM_1]))).toEqual([]);
        expect(await sees({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] })).toEqual([]);
        expect(await world.reader.page({ scope: noScope, limit: 10 })).toEqual([]);
      });

      it('is the rule of the policy for every actor and ticket: whoever the policy shows a ticket to sees it in the list, and nobody else', async () => {
        const actors = [
          agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]),
          agent([role(PRODUCT_A, 'AGENT'), role(PRODUCT_B, 'AGENT')], [TEAM_1, TEAM_3]),
          agent([role(PRODUCT_A, 'SUPERVISOR')], [TEAM_3]),
          agent([role(PRODUCT_B, 'PRODUCT_ADMIN')], []),
          agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'AGENT')], [TEAM_2]),
          agent([], [TEAM_1, TEAM_2, TEAM_3]),
        ];
        const everyone = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
        const all = await world.reader.page({ scope: scopeOf(everyone), limit: 50 });
        expect(all).toHaveLength(4);
        for (const actor of actors) {
          const expected = all.filter((row) => policy.listScopeOf(actor) !== undefined && scopeOf(actor).wholeProductIds.includes(row.productId) || (scopeOf(actor).memberProductIds.includes(row.productId) && scopeOf(actor).teamIds.includes(row.ownerTeamId))).map((r) => r.id);
          expect((await world.reader.page({ scope: scopeOf(actor), limit: 50 })).map((r) => r.id)).toEqual(expected);
        }
      });
    });

    describe('the filters: each one only takes tickets away from what the scope lets through', () => {
      it('narrows by product, by owner team, by status category and by assignee or nobody', async () => {
        const [a1, a2, b1, open, mine, unassigned] = [
          await seed({ productId: PRODUCT_A, ownerTeamId: TEAM_1 }),
          await seed({ productId: PRODUCT_A, ownerTeamId: TEAM_2 }),
          await seed({ productId: PRODUCT_B, ownerTeamId: TEAM_1 }),
          await seed({ productId: PRODUCT_A, ownerTeamId: TEAM_1, state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'OPEN', workflowVersion: 1 } }),
          await seed({ productId: PRODUCT_A, ownerTeamId: TEAM_1, assigneeId: ADA }),
          await seed({ productId: PRODUCT_A, ownerTeamId: TEAM_1, assigneeId: null }),
        ];
        const everyone = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
        const ofIds = async (criteria: Partial<TicketListCriteria>) => new Set(await page({ actor: everyone, ...criteria }));
        expect(await ofIds({ productId: PRODUCT_B })).toEqual(new Set([b1]));
        expect(await ofIds({ ownerTeamIds: [TEAM_2] })).toEqual(new Set([a2]));
        expect(await ofIds({ statusCategories: ['OPEN'] })).toEqual(new Set([open]));
        expect(await ofIds({ statusCategories: ['NEW'] })).toEqual(new Set([a1, a2, b1, mine, unassigned]));
        expect(await ofIds({ assignees: [{ agentId: ADA }] })).toEqual(new Set([mine]));
        expect(await ofIds({ assignees: ['UNASSIGNED'] })).toEqual(new Set([a1, a2, b1, open, unassigned]));
        expect(await ofIds({ productId: PRODUCT_A, ownerTeamIds: [TEAM_1], statusCategories: ['NEW'], assignees: ['UNASSIGNED'] })).toEqual(new Set([a1, unassigned]));
      });

      // Several values of one filter: a ticket with any of them (OR); several filters: every one of them (AND). An empty list of a filter is none of its values.
      it('narrows by several values of each filter: any of them within a filter, every filter at once', async () => {
        const open = { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'OPEN', workflowVersion: 1 } as const;
        const [urgentAda, highFree, normalAda, urgentGrace, highOpenTeam2, lowTeam3] = [
          await seed({ priority: 'URGENT', assigneeId: ADA }),
          await seed({ priority: 'HIGH', assigneeId: null }),
          await seed({ priority: 'NORMAL', assigneeId: ADA }),
          await seed({ priority: 'URGENT', assigneeId: GRACE }),
          await seed({ priority: 'HIGH', assigneeId: null, ownerTeamId: TEAM_2, state: open }),
          await seed({ priority: 'LOW', assigneeId: GRACE, ownerTeamId: TEAM_3 }),
        ];
        const ofIds = async (criteria: Partial<TicketListCriteria>) => new Set(await page(criteria));
        expect(await ofIds({ priorities: ['URGENT', 'HIGH'] })).toEqual(new Set([urgentAda, highFree, urgentGrace, highOpenTeam2]));
        expect(await ofIds({ statusCategories: ['NEW', 'OPEN'] })).toEqual(new Set([urgentAda, highFree, normalAda, urgentGrace, highOpenTeam2, lowTeam3]));
        expect(await ofIds({ ownerTeamIds: [TEAM_2, TEAM_3] })).toEqual(new Set([highOpenTeam2, lowTeam3]));
        expect(await ofIds({ assignees: [{ agentId: ADA }, { agentId: GRACE }] })).toEqual(new Set([urgentAda, normalAda, urgentGrace, lowTeam3]));
        expect(await ofIds({ assignees: ['UNASSIGNED', { agentId: GRACE }] })).toEqual(new Set([highFree, urgentGrace, highOpenTeam2, lowTeam3]));
        expect(await ofIds({ assignees: [{ agentId: ADA }, 'UNASSIGNED'], priorities: ['HIGH', 'NORMAL'], ownerTeamIds: [TEAM_1, TEAM_2] })).toEqual(new Set([highFree, normalAda, highOpenTeam2]));
        expect(await ofIds({ assignees: ['UNASSIGNED'], statusCategories: ['OPEN'], priorities: ['HIGH', 'URGENT'] })).toEqual(new Set([highOpenTeam2]));
        const none: Partial<TicketListCriteria>[] = [{ priorities: [] }, { statusCategories: [] }, { ownerTeamIds: [] }, { assignees: [] }];
        for (const criteria of none) expect(await page(criteria)).toEqual([]);
      });

      // Where the tickets came from (`Ticket.source`): any of the sources asked for, with the other filters; none of them is nothing.
      it('narrows by the sources of the tickets: any of them, every other filter at once', async () => {
        const [web, email, api] = [await seed({ source: 'WEB', assigneeId: ADA }), await seed({ source: 'EMAIL', assigneeId: null }), await seed({ source: 'API', assigneeId: ADA })];
        const ofIds = async (criteria: Partial<TicketListCriteria>) => new Set(await page(criteria));
        expect(await ofIds({ sources: ['EMAIL'] })).toEqual(new Set([email]));
        expect(await ofIds({ sources: ['WEB', 'API'] })).toEqual(new Set([web, api]));
        expect(await ofIds({ sources: ['WEB', 'EMAIL'], assignees: ['UNASSIGNED'] })).toEqual(new Set([email]));
        expect(await page({ sources: [] })).toEqual([]);
        const internal = await seed({ source: 'INTERNAL', assigneeId: null }); // ADR-0110 §2: the agents list an internal request like any other ticket
        expect(await ofIds({ sources: ['INTERNAL', 'EMAIL'] })).toEqual(new Set([internal, email]));
      });

      it('pages a list filtered by several values with the cursor, every ticket once and in order', async () => {
        const wanted: string[] = [];
        for (let i = 0; i < 7; i += 1) {
          const priority = (['URGENT', 'HIGH', 'LOW'] as const)[i % 3] ?? 'LOW';
          const id = await seed({ minutes: i + 1, priority, assigneeId: i % 2 === 0 ? null : ADA });
          if (i % 3 !== 2) wanted.unshift(id); // URGENT or HIGH, newest first
        }
        const criteria: Partial<TicketListCriteria> = { priorities: ['URGENT', 'HIGH'], assignees: ['UNASSIGNED', { agentId: ADA }] };
        const seen: string[] = [];
        let after: TicketListCriteria['after'];
        for (;;) {
          const rows = await world.reader.page({ scope: scopeOf(agent([role(PRODUCT_A, 'SUPERVISOR')], [])), limit: 2, ...criteria, ...(after === undefined ? {} : { after }) });
          seen.push(...rows.map((r) => r.id));
          const last = rows[rows.length - 1];
          if (rows.length < 2 || last === undefined) break;
          after = { createdAt: last.createdAt, id: last.id };
        }
        expect(seen).toEqual(wanted);
      });

      // ADR-0064 §5: a column of the board is one status; the filter only takes tickets away, like the others.
      it('narrows by status id, alone and with the other filters, and carries the workflow version of each ticket', async () => {
        const [inNew, inOpen, otherTeam, laterVersion] = [
          await seed({ productId: PRODUCT_A, ownerTeamId: TEAM_1 }),
          await seed({ productId: PRODUCT_A, ownerTeamId: TEAM_1, state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'OPEN', workflowVersion: 1 } }),
          await seed({ productId: PRODUCT_A, ownerTeamId: TEAM_2, state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'OPEN', workflowVersion: 1 } }),
          await seed({ productId: PRODUCT_A, ownerTeamId: TEAM_1, state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'OPEN', workflowVersion: 3 } }),
        ];
        const ofIds = async (criteria: Partial<TicketListCriteria>) => new Set(await page(criteria));
        expect(await ofIds({ statusId: STATUS_NEW })).toEqual(new Set([inNew]));
        expect(await ofIds({ statusId: STATUS_OPEN })).toEqual(new Set([inOpen, otherTeam, laterVersion]));
        expect(await ofIds({ statusId: STATUS_OPEN, ownerTeamIds: [TEAM_2] })).toEqual(new Set([otherTeam]));
        expect(await ofIds({ statusId: STATUS_OPEN, statusCategories: ['NEW'] })).toEqual(new Set()); // both conditions hold or nothing does
        expect(new Set(await page({ statusId: STATUS_OPEN, actor: agent([role(PRODUCT_B, 'AGENT')], [TEAM_1]) }))).toEqual(new Set()); // never wider than the scope
        for (const sort of ['newest', 'oldest', 'priority', 'triage'] as const) expect(new Set(await page({ statusId: STATUS_OPEN, sort }))).toEqual(new Set([inOpen, otherTeam, laterVersion]));
        const rows = await world.reader.page({ scope: scopeOf(agent([role(PRODUCT_A, 'SUPERVISOR')], [])), statusId: STATUS_OPEN, limit: 10 });
        expect(rows.find((r) => r.id === laterVersion)?.workflowVersion).toBe(3);
        expect(rows.find((r) => r.id === inOpen)?.workflowVersion).toBe(1);
      });

      it('answers nothing for a status that is not an id, never a fault', async () => {
        await seed();
        expect(await page({ statusId: 'nuevo' })).toEqual([]);
      });

      // ADR-0074 §1: the holders of a sync role, one status per product, as the use case resolves them: any of them.
      it('narrows by any of several statuses, of a discarded ticket the one it had, and answers nothing for none or for one that is not an id', async () => {
        const STATUS_OTHER = '00000000-0000-7000-8000-0000000000c3';
        const [inNew, inOpen, inOther] = [
          await seed(),
          await seed({ state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'OPEN', workflowVersion: 1 } }),
          await seed({ productId: PRODUCT_B, ownerTeamId: TEAM_3, state: { type: 'PRODUCT', statusId: STATUS_OTHER, statusCategory: 'OPEN', workflowVersion: 1 } }),
        ];
        const gone = await seed({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0), previous: { statusId: STATUS_OPEN, statusCategory: 'OPEN', workflowVersion: 1 } } });
        const both = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
        expect(new Set(await page({ statusIds: [STATUS_OPEN, STATUS_OTHER], actor: both }))).toEqual(new Set([inOpen, inOther]));
        expect(await page({ statusIds: [STATUS_OPEN, STATUS_OTHER] })).toEqual([inOpen]); // never wider than the scope
        expect(await page({ statusIds: [STATUS_OPEN], statusId: STATUS_NEW })).toEqual([]); // both conditions hold or nothing does
        expect(await page({ statusIds: [STATUS_OPEN], discarded: true })).toEqual([gone]);
        expect(await page({ statusIds: [] })).toEqual([]);
        expect(await page({ statusIds: [STATUS_NEW, 'nuevo'] })).toEqual([]);
        expect(await page({ statusIds: [STATUS_NEW] })).toEqual([inNew]);
      });

      it('never widens the scope: asking for a product or a team one cannot see answers nothing', async () => {
        await seed({ productId: PRODUCT_B, ownerTeamId: TEAM_3 });
        const onlyA = agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]);
        expect(await page({ actor: onlyA, productId: PRODUCT_B })).toEqual([]);
        expect(await page({ actor: onlyA, ownerTeamIds: [TEAM_3] })).toEqual([]);
        expect(await page({ actor: agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]), assignees: ['UNASSIGNED'], productId: PRODUCT_B, ownerTeamIds: [TEAM_3] })).toEqual([]);
      });

      it('answers nothing for a product or a team that is not an id, never a fault', async () => {
        await seed();
        expect(await page({ productId: 'ibu' })).toEqual([]);
        expect(await page({ ownerTeamIds: ['help-desk'] })).toEqual([]);
        expect(await page({ assignees: [{ agentId: 'ada' }] })).toEqual([]);
        expect(await page({ ownerTeamIds: [TEAM_1, 'help-desk'] })).toEqual([]); // one value that is not an id among several: nothing, never a fault
        expect(await page({ assignees: ['UNASSIGNED', { agentId: 'ada' }] })).toEqual([]);
      });

      // The use case only hands over a cursor it decoded, so this is defense in depth: a reader must never throw on what it is handed.
      it('answers nothing for a cursor whose id is not an id, never a fault', async () => {
        await seed({ minutes: 1 });
        expect(await page({ after: { createdAt: new Date(T0 + 3_600_000), id: 'not-a-uuid' } })).toEqual([]);
      });

      // ADR-0128 §4: half-open ranges [from, to) on the creation and on the last entry into a SOLVED status; either end alone; a ticket not solved has no `solvedAt`.
      it('narrows by a range of creation and by a range of the last resolution, either end alone, the end excluded', async () => {
        const at = (minutes: number): Date => new Date(T0 + minutes * 60_000);
        const solved = (minutes: number) => ({ state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'SOLVED', workflowVersion: 1 } as const, solvedAt: at(minutes) });
        const [early, middle, late, solvedEarly, solvedLate] = [
          await seed({ minutes: 10 }),
          await seed({ minutes: 20 }),
          await seed({ minutes: 30 }),
          await seed({ minutes: 1, ...solved(15) }),
          await seed({ minutes: 2, ...solved(25) }),
        ];
        const ofIds = async (criteria: Partial<TicketListCriteria>) => new Set(await page(criteria));
        expect(await ofIds({ createdFrom: at(10), createdTo: at(30) })).toEqual(new Set([early, middle]));
        expect(await ofIds({ createdFrom: at(20) })).toEqual(new Set([middle, late]));
        expect(await ofIds({ createdTo: at(10) })).toEqual(new Set([solvedEarly, solvedLate]));
        expect(await ofIds({ solvedFrom: at(15), solvedTo: at(25) })).toEqual(new Set([solvedEarly]));
        expect(await ofIds({ solvedFrom: at(16) })).toEqual(new Set([solvedLate]));
        expect(await ofIds({ solvedTo: at(30) })).toEqual(new Set([solvedEarly, solvedLate]));
        expect(await ofIds({ createdTo: at(2), solvedFrom: at(10) })).toEqual(new Set([solvedEarly]));
        expect(await world.reader.countByStatus({ scope: scopeOf(agent([role(PRODUCT_A, 'SUPERVISOR')], [])), productId: PRODUCT_A, createdFrom: at(10) }, [STATUS_NEW], 100)).toEqual([{ statusId: STATUS_NEW, count: 3 }]);
      });
    });

    // A5: the inbox at scale. Each sort is a keyset of its own on values no write changes; walking a list a page at a time must show every ticket once, in its order.
    describe('the sorts', () => {
      const everyone = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
      const walk = async (sort: 'newest' | 'oldest' | 'priority' | 'triage', size: number, extra: Partial<TicketListCriteria> = {}): Promise<string[]> => {
        const seen: string[] = [];
        let after: TicketListCriteria['after'];
        for (let pages = 0; pages < 30; pages += 1) {
          const rows = await world.reader.page({ scope: scopeOf(everyone), sort, limit: size, ...(after === undefined ? {} : { after }), ...extra });
          seen.push(...rows.map((r) => r.id));
          const last = rows[rows.length - 1];
          if (rows.length < size || last === undefined) return seen;
          after = {
            createdAt: sort === 'triage' ? last.lastMessageAt : last.createdAt,
            id: last.id,
            ...(sort === 'priority' || sort === 'triage' ? { priorityRank: { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 }[last.priority] } : {}),
            ...(sort === 'triage' ? { slaDueKey: slaDueKeyOf(last.sla) } : {}),
          };
        }
        throw new Error('the list never ends');
      };
      const seedMixed = async (): Promise<void> => {
        const priorities = ['LOW', 'URGENT', 'NORMAL', 'HIGH', 'URGENT', 'LOW', 'NORMAL', 'HIGH', 'URGENT'] as const;
        for (const [index, priority] of priorities.entries()) await seed({ minutes: Math.floor(index / 2), priority, productId: index % 3 === 0 ? PRODUCT_B : PRODUCT_A }); // pairs share an instant: the id breaks the tie
      };

      it('lists newest first by default, oldest first for `oldest`, and URGENT to LOW (the newest first within each) for `priority`', async () => {
        await seedMixed();
        const all = await world.reader.page({ scope: scopeOf(everyone), limit: 50 });
        const byNewest = [...all].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || (a.id < b.id ? 1 : -1)).map((r) => r.id);
        expect(all.map((r) => r.id)).toEqual(byNewest);
        expect((await world.reader.page({ scope: scopeOf(everyone), sort: 'newest', limit: 50 })).map((r) => r.id)).toEqual(byNewest);
        expect((await world.reader.page({ scope: scopeOf(everyone), sort: 'oldest', limit: 50 })).map((r) => r.id)).toEqual([...byNewest].reverse());
        const byPriority = await world.reader.page({ scope: scopeOf(everyone), sort: 'priority', limit: 50 });
        expect(byPriority.map((r) => r.priority)).toEqual(['URGENT', 'URGENT', 'URGENT', 'HIGH', 'HIGH', 'NORMAL', 'NORMAL', 'LOW', 'LOW']);
        for (const priority of ['URGENT', 'HIGH', 'NORMAL', 'LOW']) {
          const within = byPriority.filter((r) => r.priority === priority).map((r) => r.id);
          expect(within).toEqual(byNewest.filter((id) => within.includes(id)));
        }
      });

      // A last activity that differs from the creation, and that two tickets share: the ids break that tie too.
      const seedActive = async (): Promise<Record<string, string>> => ({
        lowWaiting: await seed({ minutes: 1, priority: 'LOW', lastMessageAt: new Date(T0 + 5 * 60_000) }),
        urgentRecent: await seed({ minutes: 2, priority: 'URGENT', lastMessageAt: new Date(T0 + 90 * 60_000) }),
        urgentWaiting: await seed({ minutes: 9, priority: 'URGENT', lastMessageAt: new Date(T0 + 10 * 60_000) }), // created last, but waiting the longest of the URGENT ones
        normalA: await seed({ minutes: 3, priority: 'NORMAL', lastMessageAt: new Date(T0 + 30 * 60_000) }),
        normalB: await seed({ minutes: 4, priority: 'NORMAL', lastMessageAt: new Date(T0 + 30 * 60_000) }), // the same instant as normalA: the id breaks the tie
        highWaiting: await seed({ minutes: 5, priority: 'HIGH', lastMessageAt: new Date(T0 + 20 * 60_000) }),
      });

      it('lists by priority and, within each priority, the ticket that has waited longest (the oldest last activity) first, the id breaking a tie', async () => {
        const t = await seedActive();
        const triage = await world.reader.page({ scope: scopeOf(everyone), sort: 'triage', limit: 50 });
        const normals = [t['normalA'] as string, t['normalB'] as string].sort();
        expect(triage.map((r) => r.id)).toEqual([t['urgentWaiting'], t['urgentRecent'], t['highWaiting'], ...normals, t['lowWaiting']]);
        // a message on a ticket moves it behind the ones that wait: the order follows the last activity, not the creation
        expect(triage.map((r) => r.priority)).toEqual(['URGENT', 'URGENT', 'HIGH', 'NORMAL', 'NORMAL', 'LOW']);
      });

      it('walks the triage list a page at a time, every ticket once, whatever the size of the page', async () => {
        await seedActive();
        const all = (await world.reader.page({ scope: scopeOf(everyone), sort: 'triage', limit: 50 })).map((r) => r.id);
        expect(all).toHaveLength(6);
        for (const size of [1, 2, 4]) expect(await walk('triage', size)).toEqual(all);
      });

      // The keys of `priority` and `triage` can change while somebody pages (a message moves the last activity, a change of priority moves the rank), unlike the creation of the other
      // sorts. A ticket then moves ahead of where the cursor is and can come again: pages are not a snapshot. This pins that behavior, so that a client dedupes by id and nobody counts on more.
      // Where a page ended, as the list use case writes it into the cursor: the instant the sort orders by (the last activity, for triage), the id and the rank.
      const cursorOf = (row: TicketListRow, sort: 'priority' | 'triage'): NonNullable<TicketListCriteria['after']> => ({
        createdAt: sort === 'triage' ? row.lastMessageAt : row.createdAt,
        id: row.id,
        priorityRank: PRIORITY_RANK[row.priority],
        ...(sort === 'triage' ? { slaDueKey: slaDueKeyOf(row.sla) } : {}),
      });

      // ...and the other way: a ticket whose priority is raised after the page it would have been in is skipped, because it now sorts before the cursor.
      it('skips a ticket whose priority is raised while paging, because it now sorts before where the first page ended', async () => {
        const [a, b, c] = [await seed({ minutes: 1, lastMessageAt: new Date(T0 + 10 * 60_000) }), await seed({ minutes: 2, lastMessageAt: new Date(T0 + 20 * 60_000) }), await seed({ minutes: 3, priority: 'LOW', lastMessageAt: new Date(T0 + 30 * 60_000) })];
        const [row] = await world.reader.page({ scope: scopeOf(everyone), sort: 'triage', limit: 1 });
        expect(row?.id).toBe(a);
        const stored = (await world.tickets.findById(c)).unwrap().toSnapshot();
        expectOk(await world.tickets.save(Ticket.fromSnapshot({ ...stored, priority: 'URGENT' }))); // it would have been the last of the list: now it is the first
        const rest = await world.reader.page({ scope: scopeOf(everyone), sort: 'triage', limit: 10, after: cursorOf(row as TicketListRow, 'triage') });
        expect(rest.map((r) => r.id)).toEqual([b]); // `c` is behind the cursor now: this walk never shows it
      });

      it('lets a ticket that is answered while paging by triage come again in a later page, after the ones that kept waiting', async () => {
        const [a, b, c] = [await seed({ minutes: 1, lastMessageAt: new Date(T0 + 10 * 60_000) }), await seed({ minutes: 2, lastMessageAt: new Date(T0 + 20 * 60_000) }), await seed({ minutes: 3, lastMessageAt: new Date(T0 + 30 * 60_000) })];
        const first = await world.reader.page({ scope: scopeOf(everyone), sort: 'triage', limit: 1 });
        expect(first.map((r) => r.id)).toEqual([a]); // the one that has waited longest
        const [row] = first;
        const stored = (await world.tickets.findById(a)).unwrap().toSnapshot();
        expectOk(await world.tickets.save(Ticket.fromSnapshot({ ...stored, lastMessageAt: new Date(T0 + 60 * 60_000) }))); // answered: its last activity is now the latest
        const rest = await world.reader.page({ scope: scopeOf(everyone), sort: 'triage', limit: 10, after: cursorOf(row as TicketListRow, 'triage') }); // the position the first page ended at
        expect(rest.map((r) => r.id)).toEqual([b, c, a]); // it moved later, past the cursor, and it comes again
      });

      it.each(['newest', 'oldest', 'priority'] as const)('walks the whole list in the order of %s, a page at a time, every ticket once, whatever the size of the page', async (sort) => {
        await seedMixed();
        const all = (await world.reader.page({ scope: scopeOf(everyone), sort, limit: 50 })).map((r) => r.id);
        expect(all).toHaveLength(9);
        for (const size of [1, 2, 4]) expect(await walk(sort, size)).toEqual(all);
      });

      it('never widens the scope, whatever the sort and the cursor', async () => {
        await seedMixed();
        const onlyA = agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]);
        for (const sort of ['newest', 'oldest', 'priority', 'triage'] as const) {
          const rows = await world.reader.page({ scope: scopeOf(onlyA), sort, limit: 50, after: { createdAt: new Date(T0 + 86_400_000), id: 'ffffffff-ffff-7fff-8fff-ffffffffffff', ...(sort === 'priority' || sort === 'triage' ? { priorityRank: 0, slaDueKey: new Date(T0) } : {}) } });
          expect(rows.every((r) => r.productId === PRODUCT_A)).toBe(true);
        }
      });

      it('answers nothing for a cursor whose id is not an id, under any sort', async () => {
        await seed();
        for (const sort of ['newest', 'oldest', 'priority', 'triage'] as const) expect(await world.reader.page({ scope: scopeOf(everyone), sort, limit: 5, after: { createdAt: new Date(T0), id: 'nope', priorityRank: 1, slaDueKey: NO_SLA_DUE } })).toEqual([]);
      });
    });

    // ADR-0058 §4: the inbox orders by priority and then the nearest due instant of a running clock; the tickets without one come after, by the longest wait.
    describe('the SLA in the list (ADR-0058 §4)', () => {
      const everyone = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
      const NOW = new Date(T0 + 600 * 60_000);
      const clockOf = (state: SlaClockState, at: { dueAt?: Date | null; breachedAt?: Date | null; metAt?: Date | null } = {}): SlaClockSnapshot => ({
        targetMinutes: 480,
        elapsedMinutes: 10,
        state,
        since: new Date(T0),
        dueAt: at.dueAt ?? null,
        breachedAt: at.breachedAt ?? null,
        metAt: at.metAt ?? null,
      });
      const slaOf = (firstResponse: SlaClockSnapshot, resolution: SlaClockSnapshot): TicketSlaSnapshot => ({ policyId: null, pausedForCustomerReply: false, firstResponse, resolution, noticesSent: [], suspended: false, firstResponseSuspended: false });
      const running = (minutes: number) => clockOf('RUNNING', { dueAt: new Date(T0 + minutes * 60_000) });
      const met = clockOf('STOPPED', { metAt: new Date(T0 + 60_000) });
      const paused = clockOf('PAUSED');
      const triageOf = async (extra: Partial<TicketListCriteria> = {}) => (await world.reader.page({ scope: scopeOf(everyone), sort: 'triage', limit: 50, ...extra })).map((r) => r.id);

      const seedClocks = async (): Promise<Record<string, string>> => ({
        noClockWaiting: await seed({ minutes: 1, lastMessageAt: new Date(T0 + 5 * 60_000) }),
        dueLate: await seed({ minutes: 2, sla: slaOf(met, running(900)) }),
        dueSoon: await seed({ minutes: 3, sla: slaOf(running(700), running(900)) }), // the nearest of its two running clocks
        breached: await seed({ minutes: 4, sla: slaOf(met, running(300)) }), // past due: the most urgent of all
        pausedOnly: await seed({ minutes: 5, lastMessageAt: new Date(T0 + 2 * 60_000), sla: slaOf(met, paused) }), // no running clock: with the ones without a clock, by its wait
        urgentNoClock: await seed({ minutes: 6, priority: 'URGENT' }), // the priority still leads
      });

      it('lists by priority, then the nearest due instant of a running clock, then the tickets without one by the longest wait', async () => {
        const t = await seedClocks();
        expect(await triageOf()).toEqual([t['urgentNoClock'], t['breached'], t['dueSoon'], t['dueLate'], t['pausedOnly'], t['noClockWaiting']]);
      });

      it('walks that order a page at a time, every ticket once, whatever the size of the page', async () => {
        await seedClocks();
        const all = await triageOf();
        for (const size of [1, 2, 4]) {
          const seen: string[] = [];
          let after: TicketListCriteria['after'];
          for (;;) {
            const rows = await world.reader.page({ scope: scopeOf(everyone), sort: 'triage', limit: size, ...(after === undefined ? {} : { after }) });
            seen.push(...rows.map((r) => r.id));
            const last = rows.at(-1);
            if (rows.length < size || last === undefined) break;
            after = { createdAt: last.lastMessageAt, id: last.id, priorityRank: PRIORITY_RANK[last.priority], slaDueKey: slaDueKeyOf(last.sla) };
          }
          expect(seen, `pages of ${String(size)}`).toEqual(all);
        }
      });

      it('carries the stored clocks of each row, for the use case to read their standing', async () => {
        const t = await seedClocks();
        const rows = await world.reader.page({ scope: scopeOf(everyone), limit: 50 });
        expect(rows.find((r) => r.id === t['dueSoon'])?.sla).toEqual(slaOf(running(700), running(900)));
        expect(rows.find((r) => r.id === t['noClockWaiting'])?.sla).toBeNull();
      });

      it('filters the breached tickets: a running clock past its due instant or a paused clock that breached, never a met one or one still on time', async () => {
        const t = await seedClocks();
        const pausedBreached = await seed({ minutes: 7, sla: slaOf(met, clockOf('PAUSED', { breachedAt: new Date(T0 + 100 * 60_000) })) });
        await seed({ minutes: 8, sla: slaOf(clockOf('STOPPED', { metAt: new Date(T0), breachedAt: new Date(T0) }), clockOf('STOPPED', { metAt: new Date(T0) })) }); // breached once, met since
        expect((await page({ breachedAsOf: NOW, actor: everyone })).sort()).toEqual([t['breached'], pausedBreached].sort());
        expect(await page({ breachedAsOf: new Date(T0 + 299 * 60_000), actor: everyone })).toEqual([pausedBreached]); // the running one breaches at T0 + 300 min
        expect(await triageOf({ breachedAsOf: NOW })).toEqual([t['breached'], pausedBreached]); // the filter keeps the order of the sort
      });

      // ADR-0074 §1 (product decision 2026-10-20): «SLA at risk» is a running clock in its last quarter (its at-risk notice handled, ADR-0058 §5) or a breached ticket.
      it('filters the tickets at risk or breached: a running clock whose at-risk notice was handled, or a breach; never a paused, met, suspended or on-time one', async () => {
        const t = await seedClocks();
        const atRisk = await seed({ minutes: 7, sla: { ...slaOf(met, running(800)), noticesSent: ['RESOLUTION.AT_RISK'] } });
        const atRiskFirst = await seed({ minutes: 8, sla: { ...slaOf(running(750), running(900)), noticesSent: ['FIRST_RESPONSE.AT_RISK'] } });
        await seed({ minutes: 9, sla: { ...slaOf(met, clockOf('PAUSED')), noticesSent: ['RESOLUTION.AT_RISK'] } }); // paused in its last quarter: not at risk now
        await seed({ minutes: 10, sla: { ...slaOf(met, running(800)), noticesSent: ['FIRST_RESPONSE.AT_RISK'] } }); // the at-risk clock was met since
        await seed({ minutes: 11, sla: { ...slaOf(met, running(800)), noticesSent: ['RESOLUTION.AT_RISK'], suspended: true } }); // the product's SLA is off now
        const asked = await page({ slaAtRiskAsOf: NOW, actor: everyone });
        expect(new Set(asked)).toEqual(new Set([t['breached'], atRisk, atRiskFirst]));
        expect(await page({ slaAtRiskAsOf: new Date(T0 + 299 * 60_000), actor: everyone, sort: 'due' })).toEqual([atRiskFirst, atRisk]); // not breached yet at that instant
      });

      // ADR-0159 §6: «En riesgo» of the inbox leaves the breached tickets to «Vencidos», so the two counts never hold the same ticket.
      it('filters the tickets at risk without the breached ones, also when another clock of the ticket is the one that breached', async () => {
        await seedClocks();
        const atRisk = await seed({ minutes: 7, sla: { ...slaOf(met, running(800)), noticesSent: ['RESOLUTION.AT_RISK'] } });
        const atRiskFirst = await seed({ minutes: 8, sla: { ...slaOf(running(750), running(900)), noticesSent: ['FIRST_RESPONSE.AT_RISK'] } });
        await seed({ minutes: 9, sla: { ...slaOf(running(200), running(800)), noticesSent: ['FIRST_RESPONSE.AT_RISK', 'RESOLUTION.AT_RISK'] } }); // the first response breached, the resolution is at risk
        await seed({ minutes: 10, sla: { ...slaOf(met, clockOf('PAUSED')), noticesSent: ['RESOLUTION.AT_RISK'] } });
        await seed({ minutes: 11, sla: { ...slaOf(met, running(800)), noticesSent: ['RESOLUTION.AT_RISK'], suspended: true } });
        expect(await page({ slaAtRiskOnlyAsOf: NOW, actor: everyone, sort: 'due' })).toEqual([atRiskFirst, atRisk]);
        expect(await page({ slaAtRiskOnlyAsOf: NOW, breachedAsOf: NOW, actor: everyone })).toEqual([]); // the two never meet
      });

      // ADR-0135 §4: a first-response clock that is missing, or suspended on its own, is not looked at: the filters and the due order read the resolution alone.
      it('leaves a missing or suspended first-response clock out of the breached and at-risk filters and of the due order', async () => {
        const noFirstOnTime = await seed({ minutes: 1, sla: { ...slaOf(met, running(900)), firstResponse: null } });
        const noFirstBreached = await seed({ minutes: 2, sla: { ...slaOf(met, running(300)), firstResponse: null } });
        const noFirstAtRisk = await seed({ minutes: 3, sla: { ...slaOf(met, running(800)), firstResponse: null, noticesSent: ['RESOLUTION.AT_RISK'] } });
        const suspendedOnTime = await seed({ minutes: 4, sla: { ...slaOf(running(200), running(1000)), firstResponseSuspended: true, noticesSent: ['FIRST_RESPONSE.AT_RISK'] } }); // its first response is past due, but suspended
        const suspendedBreached = await seed({ minutes: 5, sla: { ...slaOf(running(200), running(250)), firstResponseSuspended: true } }); // the resolution is what breaches
        const live = await seed({ minutes: 6, sla: slaOf(running(200), running(1100)) }); // both clocks counted, as before: breached through the first response
        expect((await page({ breachedAsOf: NOW, actor: everyone })).sort()).toEqual([noFirstBreached, suspendedBreached, live].sort());
        expect((await page({ slaAtRiskAsOf: NOW, actor: everyone })).sort()).toEqual([noFirstBreached, noFirstAtRisk, suspendedBreached, live].sort());
        expect(await page({ sort: 'due', actor: everyone })).toEqual([live, suspendedBreached, noFirstBreached, noFirstAtRisk, noFirstOnTime, suspendedOnTime]);
      });

      it('orders by the nearest due instant with `due` (the tickets without a running clock last) and walks it a page at a time, every ticket once', async () => {
        const t = await seedClocks();
        const all = (await world.reader.page({ scope: scopeOf(everyone), sort: 'due', limit: 50 })).map((r) => r.id);
        expect(all.slice(0, 3)).toEqual([t['breached'], t['dueSoon'], t['dueLate']]);
        expect(new Set(all.slice(3))).toEqual(new Set([t['pausedOnly'], t['noClockWaiting'], t['urgentNoClock']]));
        for (const size of [1, 2, 4]) {
          const seen: string[] = [];
          let after: TicketListCriteria['after'];
          for (;;) {
            const rows = await world.reader.page({ scope: scopeOf(everyone), sort: 'due', limit: size, ...(after === undefined ? {} : { after }) });
            seen.push(...rows.map((r) => r.id));
            const last = rows.at(-1);
            if (rows.length < size || last === undefined) break;
            after = { createdAt: last.createdAt, id: last.id, slaDueKey: slaDueKeyOf(last.sla) };
          }
          expect(seen, `pages of ${String(size)}`).toEqual(all);
        }
        expect(await world.reader.page({ scope: scopeOf(everyone), sort: 'due', limit: 5, after: { createdAt: new Date(T0), id: t['breached'] as string } })).toEqual([]); // no due key: no place to start
      });
    });

    describe('the new filters: the exact number, the priority and the topic', () => {
      const TOPIC_1 = '00000000-0000-7000-8000-0000000000f1';
      const TOPIC_2 = '00000000-0000-7000-8000-0000000000f2';
      const everyone = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
      const numberOf = async (id: string): Promise<string> => (await world.tickets.findById(id)).unwrap().number;
      const ids = async (criteria: Partial<TicketListCriteria>, actor = everyone): Promise<string[]> => (await world.reader.page({ scope: teamScopeOf(actor), limit: 50, ...criteria })).map((r) => r.id);

      it('finds the ticket of an exact number, and only if the scope lets it through', async () => {
        const [a, b] = [await seed({ ownerTeamId: TEAM_1 }), await seed({ ownerTeamId: TEAM_2 })];
        expect(await ids({ number: await numberOf(a) })).toEqual([a]);
        expect(await ids({ number: await numberOf(b) }, agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]))).toEqual([]);
        expect(await ids({ number: 'IBU-99999' })).toEqual([]);
        expect(await ids({ number: 'IBU-1' })).not.toContain(b); // exact: IBU-1 is not a prefix match of IBU-10
      });

      // ADR-0078 §5: an imported ticket is found by the number it had in Zendesk (its namespaced key), within the scope, and its row says where it came from.
      it('finds an imported ticket by its Zendesk key, only if the scope lets it through, and its row tells where it came from', async () => {
        const asImport = { source: 'EMAIL' as const, importedFrom: 'ZENDESK' as const };
        const [a, b] = [await seed({ ...asImport, externalId: 'zendesk:12345' }), await seed({ ...asImport, ownerTeamId: TEAM_2, externalId: 'zendesk:777' })];
        const opened = await seed({ externalId: 'zendesk:12345' }); // a product's own key that only looks like one: never an imported ticket
        const zendesk = (externalId: string) => ({ imported: { from: 'ZENDESK' as const, externalId } });
        expect(await ids(zendesk('zendesk:12345'))).toEqual([a]);
        expect(await ids(zendesk('zendesk:777'), agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]))).toEqual([]);
        expect(await ids(zendesk('zendesk:1234'))).toEqual([]); // exact, never a prefix
        expect(await ids(zendesk('12345'))).toEqual([]);
        const rows = await world.reader.page({ scope: teamScopeOf(everyone), limit: 50 });
        expect(rows.find((row) => row.id === a)).toMatchObject({ importedFrom: 'ZENDESK', externalNumber: '12345' });
        expect(rows.find((row) => row.id === b)).toMatchObject({ importedFrom: 'ZENDESK', externalNumber: '777' });
        expect(rows.find((row) => row.id === opened)).not.toHaveProperty('externalNumber');
      });

      // ADR-0191 §4: what is left of an erased ticket is a row of figures, and the row says why.
      it('says when the data of the person of a ticket was erased, and nothing of it on any other', async () => {
        const erasedAt = new Date('2027-01-09T12:00:00.000Z');
        const [erased, whole] = [await seed({ erasedAt }), await seed()];
        const rows = await world.reader.page({ scope: teamScopeOf(everyone), limit: 50 });
        expect(rows.find((row) => row.id === erased)).toMatchObject({ erasedAt });
        expect(rows.find((row) => row.id === whole)).not.toHaveProperty('erasedAt');
      });

      // ADR-0191 §5: the row says it, and a search by what is withheld leaves it out.
      it('says since when the data of a ticket are frozen, and leaves those out when it is asked to', async () => {
        const frozenAt = new Date('2027-01-09T12:00:00.000Z');
        const [frozen, whole] = [await seed({ frozenAt }), await seed()];
        const rows = await world.reader.page({ scope: teamScopeOf(everyone), limit: 50 });
        expect(rows.find((row) => row.id === frozen)).toMatchObject({ frozenAt });
        expect(rows.find((row) => row.id === whole)).not.toHaveProperty('frozenAt');
        expect(await ids({ withoutFrozen: true })).toEqual([whole]);
        expect((await world.reader.rowsByIds({ scope: teamScopeOf(everyone), withoutFrozen: true }, [frozen, whole])).map((row) => row.id)).toEqual([whole]);
      });

      it('narrows by priority and by topic, and by both, never widening the scope', async () => {
        const [urgent1, urgent2, normal1, normal2] = [
          await seed({ priority: 'URGENT', topicId: TOPIC_1 }),
          await seed({ priority: 'URGENT', topicId: TOPIC_2 }),
          await seed({ priority: 'NORMAL', topicId: TOPIC_1 }),
          await seed({ priority: 'NORMAL', topicId: null }),
        ];
        expect(new Set(await ids({ priorities: ['URGENT'] }))).toEqual(new Set([urgent1, urgent2]));
        expect(new Set(await ids({ topicIds: [TOPIC_1] }))).toEqual(new Set([urgent1, normal1]));
        expect(await ids({ priorities: ['NORMAL'], topicIds: [TOPIC_1] })).toEqual([normal1]);
        expect(new Set(await ids({ priorities: ['NORMAL'] }))).toEqual(new Set([normal1, normal2]));
        expect(await ids({ topicIds: [TOPIC_1] }, agent([], []))).toEqual([]);
        expect(await ids({ topicIds: ['billing'] })).toEqual([]); // not an id: nothing, never a fault
      });

      // ADR-0042: a topic with its subtopics is several topic ids; a ticket of any of them is in, one of none of them is not.
      it('narrows by several topics at once (a topic and its subtopics), and to nothing for none', async () => {
        const [one, two] = [await seed({ topicId: TOPIC_1 }), await seed({ topicId: TOPIC_2 })];
        await seed({ topicId: null });
        await seed({ topicId: '00000000-0000-7000-8000-0000000000f9' });
        expect(new Set(await ids({ topicIds: [TOPIC_1, TOPIC_2] }))).toEqual(new Set([one, two]));
        expect(new Set(await ids({ topicIds: [TOPIC_2.toUpperCase(), TOPIC_1] }))).toEqual(new Set([one, two]));
        expect(await ids({ topicIds: [TOPIC_1, 'billing'] })).toEqual([]); // one value that is not an id: nothing, never a fault
        expect(await ids({ topicIds: [] })).toEqual([]);
      });
    });

    // ADR-0091 §4: the tags of the ticket and the tags of its company (the read field), with the semantics of the other filters: any of the values of one filter, every
    // filter given. They only take tickets away.
    describe("the tag filters: the ticket's own tags and its company's", () => {
      const CHURN = '00000000-0000-7000-8000-0000000000a1';
      const MIGRATION = '00000000-0000-7000-8000-0000000000a2';
      const SALES = '00000000-0000-7000-8000-0000000000a3';
      const everyone = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
      const ids = async (criteria: Partial<TicketListCriteria>, actor = everyone): Promise<Set<string>> =>
        new Set((await world.reader.page({ scope: teamScopeOf(actor), limit: 50, ...criteria })).map((r) => r.id));

      it("narrows by the ticket's tags: any of them, with the other filters, never widening the scope; none or a value that is not an id is nothing", async () => {
        const [churn, both, migration, urgentChurn] = [
          await seed({ tagIds: [CHURN] }),
          await seed({ tagIds: [MIGRATION, CHURN] }),
          await seed({ tagIds: [MIGRATION] }),
          await seed({ tagIds: [CHURN], priority: 'URGENT', ownerTeamId: TEAM_2 }),
        ];
        await seed({ tagIds: [] });
        await seed({ tagIds: [SALES] });
        expect(await ids({ tagIds: [CHURN] })).toEqual(new Set([churn, both, urgentChurn]));
        expect(await ids({ tagIds: [CHURN, MIGRATION.toUpperCase()] })).toEqual(new Set([churn, both, migration, urgentChurn]));
        expect(await ids({ tagIds: [CHURN], priorities: ['URGENT'] })).toEqual(new Set([urgentChurn]));
        expect(await ids({ tagIds: [CHURN] }, agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]))).toEqual(new Set([churn, both]));
        expect(await ids({ tagIds: [] })).toEqual(new Set());
        expect(await ids({ tagIds: [CHURN, 'churn'] })).toEqual(new Set());
      });

      it("narrows by the company's tags (the read field), and by both kinds at once; each row tells its own tags and its company's apart", async () => {
        const [a, b, c] = [await seed({ tagIds: [SALES] }), await seed({ tagIds: [] }), await seed({ tagIds: [SALES] })];
        await seed({});
        await world.setCompanyTagIds(a, [CHURN]);
        await world.setCompanyTagIds(b, [MIGRATION, CHURN]);
        await world.setCompanyTagIds(c, [MIGRATION]);
        expect(await ids({ companyTagIds: [CHURN] })).toEqual(new Set([a, b]));
        expect(await ids({ companyTagIds: [CHURN, MIGRATION] })).toEqual(new Set([a, b, c]));
        expect(await ids({ companyTagIds: [CHURN], tagIds: [SALES] })).toEqual(new Set([a]));
        expect(await ids({ companyTagIds: [SALES] })).toEqual(new Set()); // a tag of the ticket is not one of its company
        expect(await ids({ companyTagIds: [] })).toEqual(new Set());
        expect(await ids({ companyTagIds: ['churn'] })).toEqual(new Set());
        const rows = await world.reader.page({ scope: teamScopeOf(everyone), limit: 50 });
        expect(rows.find((row) => row.id === a)).toMatchObject({ tagIds: [SALES], companyTagIds: [CHURN] });
        expect(rows.find((row) => row.id === b)).toMatchObject({ tagIds: [], companyTagIds: [MIGRATION, CHURN] });
      });

      it('applies them to the counts of the board and to the rows of a search, which share the criteria', async () => {
        const [a, b] = [await seed({ tagIds: [CHURN] }), await seed({ tagIds: [MIGRATION] })];
        await world.setCompanyTagIds(b, [CHURN]);
        const scope = teamScopeOf(everyone);
        expect(await world.reader.countByStatus({ scope, productId: PRODUCT_A, tagIds: [CHURN] }, [STATUS_NEW], 100)).toEqual([{ statusId: STATUS_NEW, count: 1 }]);
        expect(await world.reader.countByStatus({ scope, productId: PRODUCT_A, companyTagIds: [CHURN] }, [STATUS_NEW], 100)).toEqual([{ statusId: STATUS_NEW, count: 1 }]);
        expect((await world.reader.rowsByIds({ scope, tagIds: [CHURN] }, [a, b])).map((row) => row.id)).toEqual([a]);
        expect((await world.reader.rowsByIds({ scope, companyTagIds: [CHURN] }, [a, b])).map((row) => row.id)).toEqual([b]);
      });
    });

    describe('the filter by the bulletin of Shirase a ticket is linked to (ADR-0173 §5)', () => {
      const INCIDENT = '00000000-0000-7000-8000-00000000b001';
      const OTHER_INCIDENT = '00000000-0000-7000-8000-00000000b002';
      const everyone = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
      const ids = async (criteria: Partial<TicketListCriteria>, actor = everyone): Promise<string[]> =>
        (await world.reader.page({ scope: teamScopeOf(actor), limit: 50, ...criteria })).map((r) => r.id);

      it('narrows to the tickets of a bulletin, of every product the scope reaches and no other, with the rest of the filters', async () => {
        const [first, urgent, ofB] = [await seed({ bulletinId: INCIDENT }), await seed({ bulletinId: INCIDENT, priority: 'URGENT', ownerTeamId: TEAM_2 }), await seed({ bulletinId: INCIDENT, productId: PRODUCT_B, ownerTeamId: TEAM_3 })];
        await seed({ bulletinId: OTHER_INCIDENT });
        await seed({});
        expect(await ids({ bulletinId: INCIDENT })).toEqual([ofB, urgent, first]);
        expect(await ids({ bulletinId: INCIDENT.toUpperCase(), sort: 'oldest' })).toEqual([first, urgent, ofB]);
        expect(await ids({ bulletinId: INCIDENT, priorities: ['URGENT'] })).toEqual([urgent]);
        expect(await ids({ bulletinId: INCIDENT }, agent([role(PRODUCT_A, 'SUPERVISOR')], []))).toEqual([urgent, first]);
        expect(await ids({ bulletinId: INCIDENT }, agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]))).toEqual([first]);
        expect((await world.reader.rowsByIds({ scope: teamScopeOf(everyone), bulletinId: INCIDENT }, [first, ofB])).map((row) => row.id).sort()).toEqual([first, ofB].sort());
      });

      it('narrows to the tickets linked to no bulletin with `null`, and to nothing for a value that is not an id', async () => {
        const free = await seed({});
        await seed({ bulletinId: INCIDENT });
        expect(await ids({ bulletinId: null })).toEqual([free]);
        expect(await ids({ bulletinId: 'none' })).toEqual([]);
        expect(await ids({ bulletinId: OTHER_INCIDENT })).toEqual([]);
      });
    });

    // ADR-0118 §10, Q9: the custom field filters, already checked against the catalog by the use case, and the values of the columns of the inbox.
    describe('the custom field filters and columns', () => {
      const PLATFORM = '00000000-0000-7000-8000-00000000f001';
      const URGENT = '00000000-0000-7000-8000-00000000f002';
      const MODULES = '00000000-0000-7000-8000-00000000f003';
      const SEATS = '00000000-0000-7000-8000-00000000f004';
      const DUE = '00000000-0000-7000-8000-00000000f005';
      const value = (fieldId: string, key: string, data: string | number | boolean | string[], label?: string | string[]) => ({ fieldId, key, fill: 'MANUAL' as const, value: data, ...(label === undefined ? {} : { label }) });
      const ids = async (criteria: Partial<TicketListCriteria>): Promise<Set<string>> => new Set(await page(criteria));

      it('narrows by an equal value, a MULTI_SELECT holding any option, and a NUMBER or DATE range; every filter applies', async () => {
        const a = await seed({ customFields: [value(PLATFORM, 'platform', 'ios', 'iOS'), value(URGENT, 'urgent', true), value(SEATS, 'seats', 10), value(DUE, 'due', '2026-03-01')] });
        const b = await seed({ customFields: [value(PLATFORM, 'platform', 'web', 'Web'), value(URGENT, 'urgent', false), value(MODULES, 'modules', ['billing', 'stock'], ['Billing', 'Stock']), value(SEATS, 'seats', 25)] });
        const c = await seed({ customFields: [value(MODULES, 'modules', ['stock'], ['Stock']), value(SEATS, 'seats', 5), value(DUE, 'due', '2026-12-24')] });
        await seed({ customFields: [value(SEATS, 'seats', '10')] }); // a text that looks like a number is never in a numeric range
        await seed();
        expect(await ids({ customFields: [{ fieldId: PLATFORM, match: 'EQUALS', value: 'ios' }] })).toEqual(new Set([a]));
        expect(await ids({ customFields: [{ fieldId: URGENT, match: 'EQUALS', value: false }] })).toEqual(new Set([b]));
        expect(await ids({ customFields: [{ fieldId: MODULES, match: 'ANY_OF', values: ['billing', 'none'] }] })).toEqual(new Set([b]));
        expect(await ids({ customFields: [{ fieldId: MODULES, match: 'ANY_OF', values: ['stock'] }] })).toEqual(new Set([b, c]));
        expect(await ids({ customFields: [{ fieldId: SEATS, match: 'RANGE', gte: 10 }] })).toEqual(new Set([a, b]));
        expect(await ids({ customFields: [{ fieldId: SEATS, match: 'RANGE', gte: 6, lte: 20 }] })).toEqual(new Set([a]));
        expect(await ids({ customFields: [{ fieldId: DUE, match: 'RANGE', lte: '2026-06-30' }] })).toEqual(new Set([a]));
        expect(await ids({ customFields: [{ fieldId: SEATS, match: 'RANGE', gte: 1 }, { fieldId: MODULES, match: 'ANY_OF', values: ['stock'] }] })).toEqual(new Set([b, c]));
        // the value of one field never answers for another's
        expect(await ids({ customFields: [{ fieldId: PLATFORM, match: 'EQUALS', value: 'ios' }, { fieldId: SEATS, match: 'RANGE', gte: 20 }] })).toEqual(new Set());
        expect(await ids({ customFields: [{ fieldId: 'not-an-id', match: 'EQUALS', value: 'ios' }] })).toEqual(new Set());
      });

      // ADR-0120 §8: an organization field has the same id in every product that adopted it; without a product, its filter narrows the scope and never widens it.
      it('narrows across the products of the scope when no product is asked, and never reaches a product out of it', async () => {
        const PRODUCT_C = '00000000-0000-7000-8000-0000000000cc';
        const a = await seed({ customFields: [value(PLATFORM, 'platform', 'ios', 'iOS')] });
        const b = await seed({ productId: PRODUCT_B, customFields: [value(PLATFORM, 'platform', 'ios', 'iOS')] });
        await seed({ productId: PRODUCT_B, customFields: [value(PLATFORM, 'platform', 'web', 'Web')] });
        await seed({ productId: PRODUCT_C, customFields: [value(PLATFORM, 'platform', 'ios', 'iOS')] });
        const customFields = [{ fieldId: PLATFORM, match: 'EQUALS', value: 'ios' }] as const;
        const both = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
        expect(new Set(await page({ actor: both, customFields }))).toEqual(new Set([a, b]));
        expect(await page({ actor: agent([role(PRODUCT_B, 'SUPERVISOR')], []), customFields })).toEqual([b]);
      });

      it('applies them to the counts of the board and to the rows of a search', async () => {
        const [a, b] = [await seed({ customFields: [value(SEATS, 'seats', 3)] }), await seed({ customFields: [value(SEATS, 'seats', 30)] })];
        const scope = scopeOf(agent([role(PRODUCT_A, 'SUPERVISOR')], []));
        const customFields = [{ fieldId: SEATS, match: 'RANGE', gte: 10 }] as const;
        expect(await world.reader.countByStatus({ scope, productId: PRODUCT_A, customFields }, [STATUS_NEW], 100)).toEqual([{ statusId: STATUS_NEW, count: 1 }]);
        expect((await world.reader.rowsByIds({ scope, customFields }, [a, b])).map((row) => row.id)).toEqual([b]);
      });

      it('carries the values of the columns asked for only, and no values at all when none is asked', async () => {
        const a = await seed({ customFields: [value(PLATFORM, 'platform', 'ios', 'iOS'), value(SEATS, 'seats', 10), value(MODULES, 'modules', ['billing'], ['Billing'])] });
        const scope = scopeOf(agent([role(PRODUCT_A, 'SUPERVISOR')], []));
        const [row] = await world.reader.page({ scope, limit: 10, customFieldColumns: [MODULES, PLATFORM, DUE] });
        expect(row?.customFields).toEqual([value(PLATFORM, 'platform', 'ios', 'iOS'), value(MODULES, 'modules', ['billing'], ['Billing'])]);
        expect((await world.reader.rowsByIds({ scope, customFieldColumns: [SEATS] }, [a]))[0]?.customFields).toEqual([value(SEATS, 'seats', 10)]);
        expect((await world.reader.page({ scope, limit: 10 }))[0]).not.toHaveProperty('customFields');
      });
    });

    describe('the history filters: by company (the one in the snapshot of the ticket) and by customer', () => {
      const ACME = '00000000-0000-7000-8000-0000000000d1';
      const GLOBEX = '00000000-0000-7000-8000-0000000000d2';
      const JOHN = '00000000-0000-7000-8000-0000000000ca';
      const everyone = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
      const company = (companyId: string | null) => ({ contact: { companyId, displayName: 'Jane Doe', email: SECRET_EMAIL } });
      const ids = async (criteria: Partial<TicketListCriteria>, actor = everyone): Promise<string[]> => (await world.reader.page({ scope: teamScopeOf(actor), limit: 50, ...criteria })).map((r) => r.id);

      it('narrows to the tickets whose snapshot has the company, in every product the scope reaches', async () => {
        const [a1, a2, b1] = [await seed({ ...company(ACME), minutes: 1 }), await seed({ ...company(ACME), minutes: 2 }), await seed({ ...company(ACME), productId: PRODUCT_B, minutes: 3 })];
        await seed(company(GLOBEX));
        await seed(company(null));
        expect(await ids({ companyId: ACME })).toEqual([b1, a2, a1]);
        expect(await ids({ companyId: ACME, productId: PRODUCT_B })).toEqual([b1]);
      });

      it('narrows to the tickets of the customer, whatever company their snapshots carry', async () => {
        const [mine, alsoMine] = [await seed({ ...company(ACME), minutes: 1 }), await seed({ ...company(null), minutes: 2 })];
        await seed({ ...company(ACME), contactId: JOHN });
        expect(await ids({ contactId: CONTACT })).toEqual([alsoMine, mine]);
        expect(await ids({ contactId: CONTACT, companyId: ACME })).toEqual([mine]);
      });

      it('never widens the scope: a team that is not the agent\'s, and a product they have no role in, stay out', async () => {
        const mine = await seed({ ...company(ACME), ownerTeamId: TEAM_1 });
        await seed({ ...company(ACME), ownerTeamId: TEAM_2 });
        await seed({ ...company(ACME), productId: PRODUCT_B });
        expect(await ids({ companyId: ACME }, agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]))).toEqual([mine]);
        expect(await ids({ contactId: CONTACT }, agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]))).toEqual([mine]);
        expect(await ids({ companyId: ACME }, agent([], []))).toEqual([]);
      });

      // ADR-0057 §4, ADR-0055 §6: the use case adds to a specialist's history scope the tickets an escalation took to their teams; the reader lets those through in the
      // products where the agent has a role, and nowhere else.
      it('lets the tickets readable through an escalation through, in a product where the agent has a role only', async () => {
        const specialist = agent([role(PRODUCT_A, 'AGENT')], [TEAM_3]);
        const [escalated, notEscalated, elsewhere] = [await seed({ minutes: 1 }), await seed({ minutes: 2 }), await seed({ productId: PRODUCT_B, minutes: 3 })];
        const readable = (actor: ActorRef, readableTicketIds: string[]) => ({ ...teamScopeOf(actor), readableTicketIds });
        const listed = async (actor: ActorRef, readableTicketIds: string[]) => (await world.reader.page({ scope: readable(actor, readableTicketIds), contactId: CONTACT, limit: 50 })).map((r) => r.id);
        expect(await listed(specialist, [escalated, elsewhere])).toEqual([escalated]);
        expect(notEscalated).not.toBe(escalated);
        expect(await listed(agent([], [TEAM_3]), [escalated])).toEqual([]);
        expect(await listed(specialist, [])).toEqual([]);
        expect(await listed(specialist, ['not-an-id', escalated])).toEqual([escalated]); // a value that is not an id names nothing, and never fails the page
      });

      it('lists discarded tickets of a company only when asked, as everywhere else', async () => {
        const gone = await seed({ ...company(ACME), state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0), previous: { statusId: STATUS_NEW, statusCategory: 'NEW', workflowVersion: 1 } } });
        const open = await seed(company(ACME));
        expect(await ids({ companyId: ACME })).toEqual([open]);
        expect(await ids({ companyId: ACME, discarded: true })).toEqual([gone]);
      });

      it('pages the history with the cursor of the sort, in order and without repeating', async () => {
        const all = [await seed({ ...company(ACME), minutes: 1 }), await seed({ ...company(ACME), minutes: 2 }), await seed({ ...company(ACME), minutes: 3 })];
        const first = await world.reader.page({ scope: scopeOf(everyone), companyId: ACME, limit: 2 });
        expect(first.map((r) => r.id)).toEqual([all[2], all[1]]);
        const last = first[1];
        const next = await world.reader.page({ scope: scopeOf(everyone), companyId: ACME, limit: 2, after: { createdAt: last?.createdAt as Date, id: last?.id as string } });
        expect(next.map((r) => r.id)).toEqual([all[0]]);
      });

      it('answers nothing for a company or a customer that is not an id, never a fault', async () => {
        await seed(company(ACME));
        expect(await ids({ companyId: 'acme' })).toEqual([]);
        expect(await ids({ contactId: 'jane@acme.example.com' })).toEqual([]);
      });
    });

    // ADR-0064 §5: the totals of the columns of the board. One capped count per status, with the scope and the filters of the list, so a count never holds a ticket the list would not show.
    describe('the counts by status', () => {
      const STATUS_OTHER = '00000000-0000-7000-8000-0000000000c5';
      const inOpen = { state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'OPEN', workflowVersion: 1 } } as const;
      const everyone = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
      const counts = (actor: ActorRef, criteria: Omit<Partial<TicketListCriteria>, 'sort' | 'after' | 'limit' | 'statusId'>, statusIds: readonly string[], cap = 1000) =>
        world.reader.countByStatus({ scope: scopeOf(actor), ...criteria }, statusIds, cap);

      it('counts the tickets of each status asked for, in the order asked, zero for a status with none', async () => {
        await seed();
        await seed(inOpen);
        await seed(inOpen);
        expect(await counts(everyone, { productId: PRODUCT_A }, [STATUS_OPEN, STATUS_NEW, STATUS_OTHER])).toEqual([
          { statusId: STATUS_OPEN, count: 2 },
          { statusId: STATUS_NEW, count: 1 },
          { statusId: STATUS_OTHER, count: 0 },
        ]);
        expect(await counts(everyone, { productId: PRODUCT_A }, [])).toEqual([]);
      });

      it('stops counting at the cap', async () => {
        for (let i = 0; i < 3; i += 1) await seed(inOpen);
        expect(await counts(everyone, { productId: PRODUCT_A }, [STATUS_OPEN], 2)).toEqual([{ statusId: STATUS_OPEN, count: 2 }]);
        expect(await counts(everyone, { productId: PRODUCT_A }, [STATUS_OPEN], 3)).toEqual([{ statusId: STATUS_OPEN, count: 3 }]);
      });

      // ADR-0063: a role in the product sees every team of it whole; the scope still keeps out a product without a role.
      it('never counts a ticket the scope does not let through: a product without a role (every team of a product with one, ADR-0063)', async () => {
        await seed({ ownerTeamId: TEAM_1, ...inOpen });
        await seed({ ownerTeamId: TEAM_2, ...inOpen });
        await seed({ productId: PRODUCT_B, ownerTeamId: TEAM_1, ...inOpen });
        expect(await counts(agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]), { productId: PRODUCT_A }, [STATUS_OPEN])).toEqual([{ statusId: STATUS_OPEN, count: 2 }]);
        expect(await counts(agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]), { productId: PRODUCT_B }, [STATUS_OPEN])).toEqual([{ statusId: STATUS_OPEN, count: 0 }]);
        expect(await counts(agent([], [TEAM_1]), { productId: PRODUCT_A }, [STATUS_OPEN])).toEqual([{ statusId: STATUS_OPEN, count: 0 }]);
      });

      it('takes the filters of the list: assignee, category, discarded (by the status the ticket had)', async () => {
        await seed({ assigneeId: ADA, ...inOpen });
        await seed({ assigneeId: null, ...inOpen });
        await seed({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0), previous: { statusId: STATUS_OPEN, statusCategory: 'OPEN', workflowVersion: 1 } } });
        expect(await counts(everyone, { productId: PRODUCT_A, assignees: [{ agentId: ADA }] }, [STATUS_OPEN])).toEqual([{ statusId: STATUS_OPEN, count: 1 }]);
        expect(await counts(everyone, { productId: PRODUCT_A, assignees: ['UNASSIGNED'] }, [STATUS_OPEN])).toEqual([{ statusId: STATUS_OPEN, count: 1 }]);
        expect(await counts(everyone, { productId: PRODUCT_A, statusCategories: ['NEW'] }, [STATUS_OPEN])).toEqual([{ statusId: STATUS_OPEN, count: 0 }]);
        expect(await counts(everyone, { productId: PRODUCT_A }, [STATUS_OPEN])).toEqual([{ statusId: STATUS_OPEN, count: 2 }]); // the discarded one is not in a workflow
        expect(await counts(everyone, { productId: PRODUCT_A, discarded: true }, [STATUS_OPEN])).toEqual([{ statusId: STATUS_OPEN, count: 1 }]);
      });

      // ADR-0078 §5: the counts take the Zendesk key of the list too, so the board narrowed by a Zendesk number counts that ticket only.
      it('takes the Zendesk key of an imported ticket, exact and never a product\'s own key that only looks like one', async () => {
        const asImport = { source: 'EMAIL' as const, importedFrom: 'ZENDESK' as const, ...inOpen };
        await seed({ ...asImport, externalId: 'zendesk:12345' });
        await seed({ ...asImport, externalId: 'zendesk:777' });
        await seed({ ...inOpen, externalId: 'zendesk:12345' });
        const zendesk = (externalId: string) => ({ productId: PRODUCT_A, imported: { from: 'ZENDESK' as const, externalId } });
        expect(await counts(everyone, { productId: PRODUCT_A }, [STATUS_OPEN])).toEqual([{ statusId: STATUS_OPEN, count: 3 }]);
        expect(await counts(everyone, zendesk('zendesk:12345'), [STATUS_OPEN])).toEqual([{ statusId: STATUS_OPEN, count: 1 }]);
        expect(await counts(everyone, zendesk('zendesk:1234'), [STATUS_OPEN])).toEqual([{ statusId: STATUS_OPEN, count: 0 }]);
      });

      it('counts nothing for a status or a filter that is not an id, never a fault', async () => {
        await seed(inOpen);
        expect(await counts(everyone, { productId: PRODUCT_A }, ['abierto'])).toEqual([{ statusId: 'abierto', count: 0 }]);
        expect(await counts(everyone, { productId: 'ibu' }, [STATUS_OPEN])).toEqual([{ statusId: STATUS_OPEN, count: 0 }]);
      });
    });

    // ADR-0128 §3: the counts of `count_tickets` by a dimension of the ticket, with the scope and the filters of the list (never a ticket the list would not show).
    describe('the counts by a dimension (ADR-0128 §3)', () => {
      const TOPIC_1 = '00000000-0000-7000-8000-0000000000d1';
      const TOPIC_2 = '00000000-0000-7000-8000-0000000000d2';
      const inOpen = { state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'OPEN', workflowVersion: 1 } } as const;
      const everyone = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
      const grouped = async (actor: ActorRef, dimension: Parameters<TicketListReader['countGrouped']>[1], criteria: Partial<Parameters<TicketListReader['countGrouped']>[0]> = {}) =>
        [...(await world.reader.countGrouped({ scope: scopeOf(actor), ...criteria }, dimension))].sort((a, b) => `${a.key}|${a.productId}`.localeCompare(`${b.key}|${b.productId}`));

      it('counts the tickets of each category and of each priority, only the values that have tickets', async () => {
        await seed();
        await seed(inOpen);
        await seed({ ...inOpen, priority: 'URGENT' });
        expect(await grouped(everyone, 'statusCategory')).toEqual([
          { key: 'NEW', productId: null, count: 1 },
          { key: 'OPEN', productId: null, count: 2 },
        ]);
        expect(await grouped(everyone, 'priority')).toEqual([
          { key: 'NORMAL', productId: null, count: 2 },
          { key: 'URGENT', productId: null, count: 1 },
        ]);
      });

      it('counts by status and by topic with the product they belong to, and the tickets without a topic or an assignee under a null key', async () => {
        await seed({ topicId: TOPIC_1, assigneeId: ADA });
        await seed({ topicId: TOPIC_1, ...inOpen });
        await seed({ topicId: TOPIC_2, productId: PRODUCT_B, assigneeId: ADA });
        await seed({ topicId: null });
        expect(await grouped(everyone, 'statusId')).toEqual([
          { key: STATUS_NEW, productId: PRODUCT_A, count: 2 },
          { key: STATUS_NEW, productId: PRODUCT_B, count: 1 },
          { key: STATUS_OPEN, productId: PRODUCT_A, count: 1 },
        ]);
        expect(await grouped(everyone, 'topicId')).toEqual([
          { key: TOPIC_1, productId: PRODUCT_A, count: 2 },
          { key: TOPIC_2, productId: PRODUCT_B, count: 1 },
          { key: null, productId: PRODUCT_A, count: 1 },
        ]);
        expect(await grouped(everyone, 'assigneeId')).toEqual([
          { key: ADA, productId: null, count: 2 },
          { key: null, productId: null, count: 2 },
        ]);
        expect(await grouped(everyone, 'productId')).toEqual([
          { key: PRODUCT_A, productId: null, count: 3 },
          { key: PRODUCT_B, productId: null, count: 1 },
        ]);
      });

      it('never counts a ticket the scope does not let through: a product without a role stays out of every group', async () => {
        await seed();
        await seed({ productId: PRODUCT_B });
        await seed({ productId: PRODUCT_B, priority: 'URGENT' });
        expect(await grouped(agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]), 'productId')).toEqual([{ key: PRODUCT_A, productId: null, count: 1 }]);
        expect(await grouped(agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]), 'priority')).toEqual([{ key: 'NORMAL', productId: null, count: 1 }]);
        expect(await grouped(agent([], [TEAM_1]), 'priority')).toEqual([]);
        expect(await grouped(agent([role(PRODUCT_A, 'AGENT')], []), 'productId', { productId: PRODUCT_B })).toEqual([]);
      });

      it('takes the filters of the list: category, assignee, the date ranges, and the place a discarded ticket had', async () => {
        await seed({ minutes: 10, assigneeId: ADA, ...inOpen });
        await seed({ minutes: 20, assigneeId: null, ...inOpen, priority: 'HIGH' });
        await seed({ minutes: 30, state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0), previous: { statusId: STATUS_OPEN, statusCategory: 'OPEN', workflowVersion: 1 } } });
        const at = (minutes: number): Date => new Date(T0 + minutes * 60_000);
        expect(await grouped(everyone, 'priority', { statusCategories: ['OPEN'] })).toEqual([
          { key: 'HIGH', productId: null, count: 1 },
          { key: 'NORMAL', productId: null, count: 1 },
        ]);
        expect(await grouped(everyone, 'priority', { assignees: [{ agentId: ADA }] })).toEqual([{ key: 'NORMAL', productId: null, count: 1 }]);
        expect(await grouped(everyone, 'priority', { createdFrom: at(15), createdTo: at(25) })).toEqual([{ key: 'HIGH', productId: null, count: 1 }]);
        expect(await grouped(everyone, 'statusCategory', { discarded: true })).toEqual([{ key: 'OPEN', productId: null, count: 1 }]); // the category the ticket had
        expect(await grouped(everyone, 'statusId', { discarded: true })).toEqual([{ key: STATUS_OPEN, productId: PRODUCT_A, count: 1 }]);
      });

      it('counts nothing for a filter that is not an id, never a fault', async () => {
        await seed();
        expect(await grouped(everyone, 'priority', { productId: 'ibu' })).toEqual([]);
      });

      it('counts only the tickets of the tenant of the context', async () => {
        await seed();
        await inTenant(OTHER_TENANT_ID, () => seed({ priority: 'URGENT' }));
        expect(await grouped(everyone, 'priority')).toEqual([{ key: 'NORMAL', productId: null, count: 1 }]);
        expect(await inTenant(OTHER_TENANT_ID, () => grouped(everyone, 'priority'))).toEqual([{ key: 'URGENT', productId: null, count: 1 }]);
      });
    });

    // ADR-0128 §4: the counts of `count_tickets` by period; each period is [start, next start).
    describe('the counts by period (ADR-0128 §4)', () => {
      const everyone = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);
      const DAY = 86_400_000;
      const day = (n: number): Date => new Date(Date.UTC(2026, 5, 1) + n * DAY); // 2026-06-01 + n days
      const boundaries = [day(0), day(7), day(14), day(21)];
      const solved = (n: number) => ({ state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'SOLVED', workflowVersion: 1 } as const, solvedAt: day(n) });
      const bucketed = (actor: ActorRef, field: 'createdAt' | 'solvedAt', criteria: Partial<Parameters<TicketListReader['countByBuckets']>[0]> = {}, edges: readonly Date[] = boundaries) =>
        world.reader.countByBuckets({ scope: scopeOf(actor), ...criteria }, field, edges);
      const created = (n: number, extra: Partial<TicketSnapshot> = {}) => seed({ createdAt: day(n), lastMessageAt: day(n), ...extra });

      it('counts the tickets created in each period, zero for a period with none, the start included and the end excluded', async () => {
        await created(0);
        await created(6);
        await created(7); // the start of the second period
        await created(20);
        await created(21); // the end of the last one: in none
        expect(await bucketed(everyone, 'createdAt')).toEqual([2, 1, 1]);
        expect(await bucketed(everyone, 'createdAt', {}, [day(0), day(7), day(14)])).toEqual([2, 1]);
        expect(await bucketed(everyone, 'createdAt', {}, [day(8), day(14)])).toEqual([0]);
      });

      it('counts by the last entry into a solved status, and no ticket that is not solved', async () => {
        await created(0, solved(1));
        await created(0, solved(9));
        await created(0, solved(10));
        await created(0);
        expect(await bucketed(everyone, 'solvedAt')).toEqual([1, 2, 0]);
      });

      it('takes the filters and the scope of the list: never a ticket the agent could not list', async () => {
        await created(1, { priority: 'URGENT' });
        await created(2);
        await created(3, { productId: PRODUCT_B });
        expect(await bucketed(everyone, 'createdAt', { priorities: ['URGENT'] })).toEqual([1, 0, 0]);
        expect(await bucketed(agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]), 'createdAt')).toEqual([2, 0, 0]);
        expect(await bucketed(agent([], [TEAM_1]), 'createdAt')).toEqual([0, 0, 0]);
        expect(await bucketed(everyone, 'createdAt', { createdFrom: day(2) })).toEqual([2, 0, 0]);
      });

      it('answers zeros for a filter that is not an id, and nothing for fewer than two instants', async () => {
        await created(1);
        expect(await bucketed(everyone, 'createdAt', { productId: 'ibu' })).toEqual([0, 0, 0]);
        expect(await bucketed(everyone, 'createdAt', {}, [day(0)])).toEqual([]);
        expect(await bucketed(everyone, 'createdAt', {}, [])).toEqual([]);
      });
    });

    describe('the discarded tickets (ADR-0024): listed when asked for, with the same scope, and never in the normal list', () => {
      const gone = (statusCategory: 'NEW' | 'OPEN', reason: 'SPAM' | 'AUTOMATED' = 'SPAM') =>
        ({ state: { type: 'DISCARDED', reason, discardedAt: new Date(T0 + 3_600_000), previous: { statusId: STATUS_NEW, statusCategory, workflowVersion: 1 } } }) as const;
      const everyone = agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []);

      it('lists them with why and when and with the place they had, and the normal list shows none of them', async () => {
        const [normal, discarded] = [await seed({ minutes: 1 }), await seed({ minutes: 2, ...gone('OPEN', 'AUTOMATED') })];
        const rows = await world.reader.page({ scope: scopeOf(everyone), discarded: true, limit: 50 });
        expect(rows.map((r) => r.id)).toEqual([discarded]);
        expect(rows[0]).toMatchObject({ statusId: STATUS_NEW, statusCategory: 'OPEN', discard: { reason: 'AUTOMATED', discardedAt: new Date(T0 + 3_600_000) } });
        const normalRows = await world.reader.page({ scope: scopeOf(everyone), limit: 50 });
        expect(normalRows.map((r) => r.id)).toEqual([normal]);
        expect(normalRows[0]?.discard).toBeNull();
      });

      it('has the visibility of the other tickets: the scope of an agent, of a supervisor, and nothing for a triage ticket', async () => {
        const [a1, a2, b1] = [await seed({ ownerTeamId: TEAM_1, ...gone('NEW') }), await seed({ ownerTeamId: TEAM_2, ...gone('NEW') }), await seed({ productId: PRODUCT_B, ...gone('NEW') })];
        await seed({ productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' } });
        const ofIds = async (actor: ActorRef) => new Set((await world.reader.page({ scope: teamScopeOf(actor), discarded: true, limit: 50 })).map((r) => r.id));
        expect(await ofIds(agent([role(PRODUCT_A, 'AGENT')], [TEAM_1]))).toEqual(new Set([a1]));
        expect(await ofIds(agent([role(PRODUCT_A, 'SUPERVISOR')], []))).toEqual(new Set([a1, a2]));
        expect(await ofIds(everyone)).toEqual(new Set([a1, a2, b1]));
        expect(await ofIds(agent([], [TEAM_1]))).toEqual(new Set());
      });

      // Review R3-list-reader-triage-discard: a ticket discarded from triage has no product and no place it had (ADR-0018, ADR-0051). No scope reaches it, so no
      // list of a product shows it or breaks on it, whatever the filters, the sort or the page; it stays in the triage team's view only.
      it('never lists a ticket discarded from triage, which has no product, and the rest of the page is unaffected', async () => {
        const kept = await seed({ minutes: 1, ...gone('NEW') });
        const open = await seed({ minutes: 3 });
        await seed({ minutes: 2, productId: null, ownerTeamId: null, state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0 + 3_600_000), previous: null } });
        for (const sort of ['newest', 'oldest', 'priority', 'triage'] as const) {
          expect((await world.reader.page({ scope: scopeOf(everyone), discarded: true, sort, limit: 50 })).map((r) => r.id)).toEqual([kept]);
          expect((await world.reader.page({ scope: scopeOf(everyone), sort, limit: 50 })).map((r) => r.id)).toEqual([open]);
        }
        expect((await world.reader.page({ scope: scopeOf(everyone), discarded: true, statusCategories: ['NEW'], limit: 1 })).map((r) => r.id)).toEqual([kept]);
        expect(await world.reader.pageOfContact({ contactId: CONTACT, productId: PRODUCT_A, limit: 50 })).toHaveLength(1); // the customer's list: only the open one
      });

      // ADR-0064 §5: a discarded ticket is in no workflow, so it has no version to move by; the status filter reads the place it had, like the category.
      it('has no workflow version, and the status filter reads the status the ticket had', async () => {
        const [inNew, inOpen] = [await seed({ minutes: 1, ...gone('NEW') }), await seed({ minutes: 2, state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0), previous: { statusId: STATUS_OPEN, statusCategory: 'OPEN', workflowVersion: 2 } } })];
        const rows = await world.reader.page({ scope: scopeOf(everyone), discarded: true, limit: 50 });
        expect(rows.map((r) => r.workflowVersion)).toEqual([null, null]);
        expect((await world.reader.page({ scope: scopeOf(everyone), discarded: true, statusId: STATUS_OPEN, limit: 50 })).map((r) => r.id)).toEqual([inOpen]);
        expect((await world.reader.page({ scope: scopeOf(everyone), discarded: true, statusId: STATUS_NEW, limit: 50 })).map((r) => r.id)).toEqual([inNew]);
      });

      it('takes the sorts, the filters and the pages, reading the category the ticket had', async () => {
        const [low, urgent, other] = [
          await seed({ minutes: 1, priority: 'LOW', ...gone('NEW') }),
          await seed({ minutes: 2, priority: 'URGENT', ...gone('OPEN') }),
          await seed({ minutes: 3, priority: 'LOW', ...gone('NEW') }),
        ];
        const ofIds = async (criteria: Partial<TicketListCriteria>) => (await world.reader.page({ scope: scopeOf(everyone), discarded: true, limit: 50, ...criteria })).map((r) => r.id);
        expect(await ofIds({ sort: 'priority' })).toEqual([urgent, other, low]);
        expect(await ofIds({ sort: 'oldest' })).toEqual([low, urgent, other]);
        expect(await ofIds({ statusCategories: ['OPEN'] })).toEqual([urgent]);
        expect(await ofIds({ statusCategories: ['NEW'] })).toEqual([other, low]);
        expect(await ofIds({ limit: 2 })).toEqual([other, urgent]);
        expect(await ofIds({ limit: 2, after: { createdAt: new Date(T0 + 2 * 60_000), id: urgent } })).toEqual([low]);
      });
    });

    it('lists tickets in a workflow only: not a discarded ticket (counted apart, ADR-0024) and not one in triage', async () => {
      const visible = await seed();
      await seed({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0), previous: { statusId: STATUS_NEW, statusCategory: 'NEW', workflowVersion: 1 } } });
      await seed({ productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' } });
      expect(await page()).toEqual([visible]);
    });

    // ADR-0035 section 6: the customer lists their own tickets. The scope is the contact AND the product of their token, in the query; the facts are the customer's
    // (ADR-0034 section 6): no status, assignee, team, counters, last activity or message; and where a ticket came from, by id.
    describe('pageOfContact: the tickets of a customer, in the product of their token', () => {
      const OTHER_CONTACT = '00000000-0000-7000-8000-0000000000cd';
      const FROM = '00000000-0000-7000-8000-0000000000a1';
      const FROM_MESSAGE = '00000000-0000-7000-8000-0000000000d1';
      const mine = async (criteria: Partial<Parameters<TicketListReader['pageOfContact']>[0]> = {}) =>
        world.reader.pageOfContact({ contactId: CONTACT, productId: PRODUCT_A, limit: 50, ...criteria });
      const idsOf = async (criteria: Partial<Parameters<TicketListReader['pageOfContact']>[0]> = {}): Promise<string[]> => (await mine(criteria)).map((row) => row.id);

      it('answers the tickets of the contact newest first, as the id, the number, when it was opened and where it came from: nothing else', async () => {
        const [first, second] = [await seed({ minutes: 1 }), await seed({ minutes: 2, origin: { kind: 'SPLIT', ticketId: FROM, messageId: FROM_MESSAGE } })];
        const rows = await mine();
        expect(rows.map((r) => r.id)).toEqual([second, first]);
        expect(rows[1]).toEqual({ id: first, number: expect.stringMatching(/^IBU-\d+$/), createdAt: new Date(T0 + 60_000), origin: null, subject: expect.any(String), statusCategory: expect.any(String), statusId: STATUS_NEW, productId: PRODUCT_A, aliasLabel: null });
        expect(rows[0]?.origin).toEqual({ kind: 'SPLIT', ticketId: FROM }); // the ticket it came from, by id: not the message
        expect(JSON.stringify(rows)).not.toMatch(new RegExp(`${SECRET_EMAIL}|Jane|assigneeId|ownerTeamId|messageCount|lastMessageAt`)); // statusId: read for the use case, never handed over (ADR-0053 §7)
      });

      // ADR-0043: the customer's own words (the original subject, else the excerpt) and the category of the status; never the working subject.
      it('answers the subject the customer opened the ticket with, else the excerpt, and the category of its status', async () => {
        const titled = await seed({ minutes: 1, originalSubject: 'No puedo entrar', subject: 'Acceso: SSO caído' });
        const untitled = await seed({ minutes: 2, originalSubject: null, subject: 'Reescrito', state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'SOLVED', workflowVersion: 1 } });
        const rows = await mine();
        expect(rows.find((row) => row.id === titled)).toMatchObject({ subject: 'No puedo entrar', statusCategory: 'NEW' });
        expect(rows.find((row) => row.id === untitled)).toMatchObject({ subject: 'My invoice is wrong', statusCategory: 'SOLVED' });
        expect(JSON.stringify(rows)).not.toMatch(/SSO|Reescrito/);
      });

      // ADR-0110 §2: an internal request is in no view of the customer, even of the contact it was opened with, though the agents list it like any other.
      it('never lists an internal request', async () => {
        const own = await seed({ minutes: 1 });
        await seed({ minutes: 2, source: 'INTERNAL' });
        expect(await idsOf()).toEqual([own]);
      });

      // ADR-0024, ADR-0043: a discarded ticket is in no list of the customer, and a ticket in triage has no product; neither can reach a row, which always has a category.
      it('never lists a discarded ticket or one in triage, so every row has the category of a status', async () => {
        const own = await seed({ minutes: 1 });
        await seed({ minutes: 2, state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0), previous: { statusId: STATUS_NEW, statusCategory: 'NEW', workflowVersion: 1 } } });
        await seed({ minutes: 3, productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' } });
        const rows = await mine();
        expect(rows.map((row) => row.id)).toEqual([own]);
        expect(rows.every((row) => typeof row.statusCategory === 'string')).toBe(true);
      });

      // ADR-0107 §15: when a SOLVED ticket was solved («Resuelta el 24 oct»); a ticket without the date (not solved, or stored before it) carries no key.
      it('answers when a SOLVED ticket was solved, and no key for a ticket without the date', async () => {
        const solvedAt = new Date(T0 + 30 * 60_000);
        const solved = await seed({ minutes: 1, state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'SOLVED', workflowVersion: 1 }, solvedAt });
        const open = await seed({ minutes: 2 });
        const rows = await mine();
        expect(rows.find((row) => row.id === solved)).toMatchObject({ solvedAt });
        expect(rows.find((row) => row.id === open)).not.toHaveProperty('solvedAt');
      });

      it('says a follow-up came from the ticket it continues', async () => {
        const followUp = await seed({ origin: { kind: 'FOLLOW_UP', ticketId: FROM } });
        expect((await mine())[0]).toMatchObject({ id: followUp, origin: { kind: 'FOLLOW_UP', ticketId: FROM } });
      });

      it('never answers the tickets of another contact, nor those of the same contact in another product: the token of a product opens nothing of another', async () => {
        const own = await seed();
        await seed({ contactId: OTHER_CONTACT });
        await seed({ productId: PRODUCT_B });
        expect(await idsOf()).toEqual([own]);
        expect(await idsOf({ contactId: OTHER_CONTACT })).toHaveLength(1);
        expect(await idsOf({ productId: PRODUCT_B })).toHaveLength(1);
        expect(await idsOf({ contactId: '00000000-0000-7000-8000-0000000000ce' })).toEqual([]);
      });

      it('lists tickets in a workflow only, whatever their category (CLOSED and SOLVED too): not a discarded ticket (ADR-0024) and not one in triage', async () => {
        const [fresh, solved, closed] = [
          await seed({ minutes: 1 }),
          await seed({ minutes: 2, state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'SOLVED', workflowVersion: 1 } }),
          await seed({ minutes: 3, state: { type: 'PRODUCT', statusId: STATUS_OPEN, statusCategory: 'CLOSED', workflowVersion: 1 } }),
        ];
        await seed({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0), previous: { statusId: STATUS_NEW, statusCategory: 'NEW', workflowVersion: 1 } } });
        await seed({ productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' } });
        expect(await idsOf()).toEqual([closed, solved, fresh]);
      });

      // ADR-0116 §9: a group's customer reaches the member products and the tickets that entered through the group, in the query; the label rides along, never the group.
      describe('for a customer of a group', () => {
        const GROUP = '00000000-0000-7000-8000-0000000000f1';
        const OTHER_GROUP = '00000000-0000-7000-8000-0000000000f2';
        const ALIAS = '00000000-0000-7000-8000-0000000000f3';
        const PRODUCT_C = '00000000-0000-7000-8000-0000000000cc';
        const ofGroup = async (memberProductIds: readonly string[], extra: { after?: { createdAt: Date; id: string }; limit?: number; groupId?: string } = {}) =>
          world.reader.pageOfContact({ contactId: CONTACT, groupId: extra.groupId ?? GROUP, memberProductIds, limit: extra.limit ?? 50, ...(extra.after === undefined ? {} : { after: extra.after }) });
        const entered = (groupId: string, productId: string, minutes: number) => seed({ minutes, productId, groupId, aliasId: ALIAS, aliasLabel: 'Algo no funciona' });

        it('answers the contact\'s tickets of the member products and the ones that entered through the group, newest first, with the stored label', async () => {
          const ofA = await seed({ minutes: 1 });
          const ofB = await seed({ minutes: 2, productId: PRODUCT_B });
          const through = await entered(GROUP, PRODUCT_C, 3);
          await seed({ minutes: 4, productId: PRODUCT_C });
          await entered(OTHER_GROUP, PRODUCT_C, 5);
          await seed({ minutes: 6, contactId: OTHER_CONTACT });
          await seed({ minutes: 7, source: 'INTERNAL' });
          const rows = await ofGroup([PRODUCT_A, PRODUCT_B]);
          expect(rows.map((row) => row.id)).toEqual([through, ofB, ofA]);
          expect(rows.map((row) => [row.productId, row.aliasLabel])).toEqual([[PRODUCT_C, 'Algo no funciona'], [PRODUCT_B, null], [PRODUCT_A, null]]);
        });

        it('answers only the tickets that entered through the group without members, and nothing for a group or a contact that is not an id', async () => {
          await seed({ minutes: 1 });
          const through = await entered(GROUP, PRODUCT_A, 2);
          expect((await ofGroup([])).map((row) => row.id)).toEqual([through]);
          expect((await ofGroup(['not-an-id'])).map((row) => row.id)).toEqual([through]);
          expect(await ofGroup([PRODUCT_A], { groupId: 'not-an-id' })).toEqual([]);
          expect(await world.reader.pageOfContact({ contactId: 'not-an-id', groupId: GROUP, memberProductIds: [PRODUCT_A], limit: 50 })).toEqual([]);
        });

        it('pages on (createdAt, id) like the product customer\'s list', async () => {
          const [first, second, third] = [await seed({ minutes: 1 }), await entered(GROUP, PRODUCT_C, 2), await seed({ minutes: 3, productId: PRODUCT_B })];
          const page = await ofGroup([PRODUCT_A, PRODUCT_B], { limit: 2 });
          expect(page.map((row) => row.id)).toEqual([third, second]);
          const last = page[1] as { createdAt: Date; id: string };
          expect((await ofGroup([PRODUCT_A, PRODUCT_B], { after: { createdAt: last.createdAt, id: last.id } })).map((row) => row.id)).toEqual([first]);
        });

        it('is the rule of the policy for a customer of a group', async () => {
          await seed({ minutes: 1 });
          await seed({ minutes: 2, productId: PRODUCT_B });
          await entered(GROUP, PRODUCT_C, 3);
          await entered(OTHER_GROUP, PRODUCT_B, 4);
          await seed({ minutes: 5, contactId: OTHER_CONTACT });
          const actor: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, groupId: GROUP, companyScope: false, memberProductIds: [PRODUCT_A] };
          const listed = new Set((await ofGroup([PRODUCT_A])).map((row) => row.id));
          const all = await world.reader.page({ scope: { wholeProductIds: [PRODUCT_A, PRODUCT_B, PRODUCT_C], memberProductIds: [], teamIds: [] }, limit: 50 });
          const expected = new Set<string>();
          for (const row of all) if (policy.viewerOf(actor, (await world.tickets.findById(row.id)).unwrap()).isSome()) expected.add(row.id);
          expect(expected.size).toBe(2);
          expect(listed).toEqual(expected);
        });
      });

      it('is the rule of the policy for every contact and ticket: whoever the policy shows a ticket to as its customer sees it in the list when it is in a workflow, and nobody else', async () => {
        for (const [contactId, productId] of [[CONTACT, PRODUCT_A], [CONTACT, PRODUCT_B], [OTHER_CONTACT, PRODUCT_A]] as const) await seed({ contactId, productId });
        const all = world.tickets;
        const actors: ActorRef[] = [
          { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, productId: PRODUCT_A, companyScope: false },
          { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: CONTACT, productId: PRODUCT_B, companyScope: true }, // a company scope does not widen it
          { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: OTHER_CONTACT, productId: PRODUCT_A, companyScope: false },
          { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: OTHER_CONTACT, productId: PRODUCT_B, companyScope: false },
        ];
        for (const actor of actors) {
          const { contactId, productId } = actor as { contactId: string; productId: string };
          const listed = new Set(await idsOf({ contactId, productId }));
          const seeAll = scopeOf(agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], []));
          const tickets = await world.reader.page({ scope: seeAll, limit: 50 });
          const expected = new Set<string>();
          for (const row of tickets) if (policy.viewerOf(actor, (await all.findById(row.id)).unwrap()).isSome()) expected.add(row.id);
          expect(listed).toEqual(expected);
        }
      });

      // ADR-0041: the other open tickets of a customer in a product, among the ones the agent may see.
    describe('the open tickets of a contact (ADR-0041): counted and walked by id, inside the scope', () => {
      const OTHER_CONTACT = '00000000-0000-7000-8000-0000000000ca';
      const inCategory = (statusCategory: 'NEW' | 'OPEN' | 'WAITING_CUSTOMER' | 'ON_HOLD' | 'SOLVED' | 'CLOSED') => ({ state: { type: 'PRODUCT' as const, statusId: STATUS_OPEN, statusCategory, workflowVersion: 1 } });
      const discarded = { state: { type: 'DISCARDED' as const, reason: 'SPAM' as const, discardedAt: new Date(T0), previous: { statusId: STATUS_NEW, statusCategory: 'NEW' as const, workflowVersion: 1 } } };
      const supervisor = agent([role(PRODUCT_A, 'SUPERVISOR')], []);
      const asked = (over: Partial<Parameters<TicketListReader['countOpenOfContact']>[0]> = {}) => ({ scope: scopeOf(supervisor), contactId: CONTACT, productId: PRODUCT_A, excludeTicketId: '00000000-0000-7000-8000-0000000000ff', ...over });

      it('counts the NEW, OPEN, WAITING_CUSTOMER and ON_HOLD tickets of the contact in the product, and no solved, closed or discarded one', async () => {
        const open = [await seed(inCategory('NEW')), await seed(inCategory('OPEN')), await seed(inCategory('WAITING_CUSTOMER')), await seed(inCategory('ON_HOLD'))];
        await seed(inCategory('SOLVED'));
        await seed(inCategory('CLOSED'));
        await seed(discarded);
        expect(await world.reader.countOpenOfContact(asked())).toBe(4);
        expect(await world.reader.openIdsOfContact({ ...asked(), limit: 10 })).toEqual([...open].sort());
      });

      it('leaves out the ticket asked from, another contact and another product', async () => {
        const mine = await seed(inCategory('OPEN'));
        const here = await seed(inCategory('OPEN'));
        await seed({ ...inCategory('OPEN'), contactId: OTHER_CONTACT });
        await seed({ ...inCategory('OPEN'), productId: PRODUCT_B });
        expect(await world.reader.countOpenOfContact(asked({ excludeTicketId: here }))).toBe(1);
        expect(await world.reader.openIdsOfContact({ ...asked({ excludeTicketId: here }), limit: 10 })).toEqual([mine]);
      });

      // ADR-0092 §2: a ticket in triage takes a company by domain, but only the system's walk reaches it; a link made from a ticket never does.
      it('never counts or walks a ticket of the contact in triage: it has no product', async () => {
        const open = await seed(inCategory('OPEN'));
        await seed({ productId: null, ownerTeamId: null, state: { type: 'PENDING_TRIAGE' } });
        const everywhere = scopeOf(agent([role(PRODUCT_A, 'SUPERVISOR'), role(PRODUCT_B, 'SUPERVISOR')], [TEAM_1, TEAM_2]));
        expect(await world.reader.countOpenOfContact(asked({ scope: everywhere }))).toBe(1);
        expect(await world.reader.openIdsOfContact({ ...asked({ scope: everywhere }), limit: 10 })).toEqual([open]);
      });

      it('only sees what the scope lets through: a member of another team counts nothing of a team that is not theirs', async () => {
        await seed({ ...inCategory('OPEN'), ownerTeamId: TEAM_1 });
        await seed({ ...inCategory('OPEN'), ownerTeamId: TEAM_2 });
        const member = agent([role(PRODUCT_A, 'AGENT')], [TEAM_2]);
        expect(await world.reader.countOpenOfContact(asked({ scope: teamScopeOf(member) }))).toBe(1);
        expect(await world.reader.countOpenOfContact(asked({ scope: noScope }))).toBe(0);
        expect(await world.reader.openIdsOfContact({ ...asked({ scope: noScope }), limit: 10 })).toEqual([]);
      });

      it('walks the ids in order, a page at a time, after the last one it gave', async () => {
        const all = [await seed(inCategory('OPEN')), await seed(inCategory('OPEN')), await seed(inCategory('OPEN'))].sort();
        const first = await world.reader.openIdsOfContact({ ...asked(), limit: 2 });
        expect(first).toEqual(all.slice(0, 2));
        expect(await world.reader.openIdsOfContact({ ...asked(), limit: 2, afterId: first[1] as string })).toEqual(all.slice(2));
      });

      it('answers nothing for a contact or a product that is not an id', async () => {
        await seed(inCategory('OPEN'));
        expect(await world.reader.countOpenOfContact(asked({ contactId: 'Jane' }))).toBe(0);
        expect(await world.reader.openIdsOfContact({ ...asked({ productId: 'IBU' }), limit: 10 })).toEqual([]);
      });
    });

    describe('keyset pagination on (createdAt, id), newest first', () => {
        it('walks the whole list page by page: every ticket once, in the same order as one big page', async () => {
          for (let i = 0; i < 7; i += 1) await seed({ minutes: i });
          const whole = await idsOf();
          const collected: string[] = [];
          let after: TicketListCriteria['after'];
          for (let guard = 0; guard < 10; guard += 1) {
            const rows = await mine({ limit: 3, ...(after === undefined ? {} : { after }) });
            if (rows.length === 0) break;
            collected.push(...rows.map((r) => r.id));
            const last = rows[rows.length - 1];
            after = { createdAt: last!.createdAt, id: last!.id };
          }
          expect(collected).toEqual(whole);
          expect(new Set(collected).size).toBe(7);
        });

        it('breaks a tie of instants by id, descending, without losing or repeating a ticket across the page that splits the tie', async () => {
          for (let i = 0; i < 5; i += 1) await seed({ minutes: 10 });
          const whole = await idsOf();
          expect(whole).toEqual([...whole].sort().reverse());
          const first = await mine({ limit: 2 });
          const last = first[1]!;
          const second = await mine({ limit: 10, after: { createdAt: last.createdAt, id: last.id } });
          expect([...first.map((r) => r.id), ...second.map((r) => r.id)]).toEqual(whole);
        });

        it('is not moved by what happens to the tickets between pages: one that is assigned or answered keeps its place', async () => {
          const [oldest, middle, newest] = [await seed({ minutes: 1 }), await seed({ minutes: 2 }), await seed({ minutes: 3 })];
          const first = await mine({ limit: 1 });
          expect(first.map((r) => r.id)).toEqual([newest]);
          const moved = (await world.tickets.findById(oldest)).unwrap();
          expectOk(moved.assign(ADA, 'NEW', ctx));
          expectOk(moved.acceptMessage('NEW', ctx));
          expectOk(await world.tickets.save(moved));
          expect((await mine({ limit: 10, after: { createdAt: first[0]!.createdAt, id: first[0]!.id } })).map((r) => r.id)).toEqual([middle, oldest]);
        });

        it('answers at most `limit` rows, and fewer when there are fewer', async () => {
          for (let i = 0; i < 4; i += 1) await seed();
          expect(await mine({ limit: 3 })).toHaveLength(3);
          expect(await mine({ limit: 50 })).toHaveLength(4);
        });
      });

      it('answers nothing for a contact or a product that is not an id, and for a cursor whose id is not one, never a fault', async () => {
        await seed();
        expect(await idsOf({ contactId: 'jane' })).toEqual([]);
        expect(await idsOf({ productId: 'ibu' })).toEqual([]);
        expect(await idsOf({ after: { createdAt: new Date(T0 + 3_600_000), id: 'not-a-uuid' } })).toEqual([]);
      });
    });

    describe('keyset pagination on (createdAt, id), newest first', () => {
      it('walks the whole list page by page: every ticket once, in the same order as one big page', async () => {
        for (let i = 0; i < 7; i += 1) await seed({ minutes: i });
        const whole = await page({ limit: 50 });
        const collected: string[] = [];
        let after: TicketListCriteria['after'];
        for (let guard = 0; guard < 10; guard += 1) {
          const rows = await world.reader.page({ scope: scopeOf(agent([role(PRODUCT_A, 'SUPERVISOR')], [])), limit: 3, ...(after === undefined ? {} : { after }) });
          if (rows.length === 0) break;
          collected.push(...rows.map((r) => r.id));
          const last = rows[rows.length - 1];
          after = { createdAt: last!.createdAt, id: last!.id };
        }
        expect(collected).toEqual(whole);
        expect(new Set(collected).size).toBe(7);
      });

      it('breaks a tie of instants by id, descending, without losing or repeating a ticket across the page that splits the tie', async () => {
        for (let i = 0; i < 5; i += 1) await seed({ minutes: 10 }); // five tickets created at the same instant
        const whole = await page();
        expect(whole).toEqual([...whole].sort().reverse()); // by id, descending
        const first = await world.reader.page({ scope: scopeOf(agent([role(PRODUCT_A, 'SUPERVISOR')], [])), limit: 2 });
        const last = first[1]!;
        const second = await world.reader.page({ scope: scopeOf(agent([role(PRODUCT_A, 'SUPERVISOR')], [])), limit: 10, after: { createdAt: last.createdAt, id: last.id } });
        expect([...first.map((r) => r.id), ...second.map((r) => r.id)]).toEqual(whole);
      });

      it('is not moved by what happens to the tickets between pages: a ticket that is assigned or answered keeps its place', async () => {
        const [oldest, middle, newest] = [await seed({ minutes: 1 }), await seed({ minutes: 2 }), await seed({ minutes: 3 })];
        const scope = scopeOf(agent([role(PRODUCT_A, 'SUPERVISOR')], []));
        const first = await world.reader.page({ scope, limit: 1 });
        expect(first.map((r) => r.id)).toEqual([newest]);
        const moved = (await world.tickets.findById(oldest)).unwrap();
        expectOk(moved.assign(ADA, 'NEW', ctx));
        expectOk(moved.acceptMessage('NEW', ctx));
        expectOk(await world.tickets.save(moved)); // the oldest ticket is now the one with the latest activity
        const rest = await world.reader.page({ scope, limit: 10, after: { createdAt: first[0]!.createdAt, id: first[0]!.id } });
        expect(rest.map((r) => r.id)).toEqual([middle, oldest]);
      });

      it('answers at most `limit` rows, and fewer when there are fewer', async () => {
        for (let i = 0; i < 4; i += 1) await seed();
        expect(await page({ limit: 3 })).toHaveLength(3);
        expect(await page({ limit: 50 })).toHaveLength(4);
        expect(await page({ limit: 1 })).toHaveLength(1);
      });
    });

    // ADR-0082 §5: the rows of the tickets a search found, read again with the scope and the filters of the list, in the order of the search.
    describe('rowsByIds: the rows of the tickets a search found', () => {
      const supervisor = agent([role(PRODUCT_A, 'SUPERVISOR')], []);
      const rows = async (ids: readonly string[], criteria: Partial<TicketListCriteria> = {}) => world.reader.rowsByIds({ scope: scopeOf(supervisor), ...criteria }, ids);

      it('answers the rows in the order of the ids, each as the list shows it', async () => {
        const [first, second, third] = [await seed({ minutes: 1 }), await seed({ minutes: 2, subject: 'Factura' }), await seed({ minutes: 3 })];
        const answered = await rows([first, third, second]);
        expect(answered.map((row) => row.id)).toEqual([first, third, second]);
        const listed = await world.reader.page({ scope: scopeOf(supervisor), limit: 10 });
        expect(answered[2]).toEqual(listed.find((row) => row.id === second));
        expect(JSON.stringify(answered)).not.toContain(SECRET_EMAIL);
      });

      it('leaves out what the scope or the filters do not let through, an id it does not know and a value that is not an id', async () => {
        const [mine, other, discarded] = [
          await seed(),
          await seed({ productId: PRODUCT_B }),
          await seed({ state: { type: 'DISCARDED', reason: 'SPAM', discardedAt: new Date(T0), previous: { statusId: STATUS_NEW, statusCategory: 'NEW', workflowVersion: 1 } } }),
        ];
        const unknown = '00000000-0000-7000-8000-0000000000fe';
        expect((await rows([other, mine, discarded, unknown, 'not-an-id'])).map((row) => row.id)).toEqual([mine]);
        expect((await rows([mine, discarded], { discarded: true })).map((row) => row.id)).toEqual([discarded]);
        expect(await rows([mine], { statusCategories: ['OPEN'] })).toEqual([]);
        expect(await world.reader.rowsByIds({ scope: noScope }, [mine])).toEqual([]);
      });

      it('answers nothing to no ids, and each ticket once', async () => {
        const id = await seed();
        expect(await rows([])).toEqual([]);
        expect((await rows([id, id.toUpperCase(), id])).map((row) => row.id)).toEqual([id]);
      });
    });

    // ADR-0030: the same product, team and customer ids in another tenant are another tenant's tickets. Every query of the reader stays in the tenant of the context.
    describe('isolation between tenants (ADR-0030)', () => {
      const supervisor = agent([role(PRODUCT_A, 'SUPERVISOR')], [TEAM_1]);
      const open = (over: Partial<Parameters<TicketListReader['countOpenOfContact']>[0]> = {}) => ({ scope: scopeOf(supervisor), contactId: CONTACT, productId: PRODUCT_A, excludeTicketId: '00000000-0000-7000-8000-0000000000ff', ...over });

      it('lists, pages, counts and walks only the tickets of the tenant of the context', async () => {
        const here = await seed();
        const there = await inTenant(OTHER_TENANT_ID, () => seed());
        expect(await page({ actor: supervisor })).toEqual([here]);
        expect(await inTenant(OTHER_TENANT_ID, () => page({ actor: supervisor }))).toEqual([there]);
        expect((await world.reader.pageOfContact({ contactId: CONTACT, productId: PRODUCT_A, limit: 50 })).map((row) => row.id)).toEqual([here]);
        expect(await world.reader.countOpenOfContact(open())).toBe(1);
        expect(await world.reader.openIdsOfContact({ ...open(), limit: 10 })).toEqual([here]);
        expect(await inTenant(OTHER_TENANT_ID, () => world.reader.openIdsOfContact({ ...open(), limit: 10 }))).toEqual([there]);
        expect((await world.reader.rowsByIds({ scope: scopeOf(supervisor) }, [here, there])).map((row) => row.id)).toEqual([here]);
      });
    });
  });
}

export { describe };
