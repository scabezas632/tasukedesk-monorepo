import { describe, expect, it, vi } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { EscalationPolicy } from '../../application/escalation.policy.js';
import type { Escalation } from '../../domain/escalation.js';
import { ReadableEscalationsOfTicket } from '../readable-escalations.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const TECH = '00000000-0000-7000-8000-0000000000b2';
const BILLING = '00000000-0000-7000-8000-0000000000b3';
const AT_TECH = '00000000-0000-7000-8000-0000000000e1';
const AT_BILLING = '00000000-0000-7000-8000-0000000000e2';
const GONE = '00000000-0000-7000-8000-0000000000e3';

const agent = (role: ProductRole, teamIds: readonly string[]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-0000000000a1', tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds });
/** What the policy reads of an escalation: its parties. */
const escalationAt = (id: string, teamId: string) => ({ id, productId: PRODUCT, ownerTeamId: HELP_DESK, teamId, holderId: null }) as unknown as Escalation;
const store = { findById: (id: string) => Promise.resolve(id === AT_TECH ? Some(escalationAt(AT_TECH, TECH)) : id === AT_BILLING ? Some(escalationAt(AT_BILLING, BILLING)) : None) };

/** ADR-0067 §4: the facts of an escalation follow the rule of the escalations of a ticket (`EscalationPolicy.canRead`). */
describe('ReadableEscalationsOfTicket', () => {
  const readable = new ReadableEscalationsOfTicket(store, new EscalationPolicy());

  it.each<[string, ActorRef, string[]]>([
    ['the help desk that escalated reads both', agent('AGENT', [HELP_DESK]), [AT_TECH, AT_BILLING]],
    ['a member of the team of the current leg reads that one only', agent('AGENT', [TECH]), [AT_TECH]],
    ['a SUPERVISOR of the product reads both', agent('SUPERVISOR', []), [AT_TECH, AT_BILLING]],
    ['an agent of another team reads none', agent('AGENT', ['00000000-0000-7000-8000-0000000000b9']), []],
  ])('%s', async (_, actor, expected) => {
    expect(await readable.readableOf(actor, [AT_TECH, AT_BILLING, GONE])).toEqual(expected);
  });

  it('never reads an escalation that does not exist', async () => {
    expect(await readable.readableOf(agent('SUPERVISOR', []), [GONE])).toEqual([]);
  });

  it('looks each escalation up once and names it once, however many times the history names it', async () => {
    const findById = vi.fn(store.findById);
    const deduped = new ReadableEscalationsOfTicket({ findById }, new EscalationPolicy());
    expect(await deduped.readableOf(agent('SUPERVISOR', []), [AT_TECH, AT_BILLING, AT_TECH, AT_TECH])).toEqual([AT_TECH, AT_BILLING]);
    expect(findById.mock.calls.map(([id]) => id)).toEqual([AT_TECH, AT_BILLING]);
  });

  it('asks for every escalation at once instead of one after the other, and keeps the order the history named them in', async () => {
    const pending = new Map<string, (found: Awaited<ReturnType<typeof store.findById>>) => void>();
    const findById = vi.fn((id: string) => new Promise<Awaited<ReturnType<typeof store.findById>>>((resolve) => pending.set(id, resolve)));
    const reading = new ReadableEscalationsOfTicket({ findById }, new EscalationPolicy()).readableOf(agent('SUPERVISOR', []), [AT_TECH, AT_BILLING]);
    await Promise.resolve();
    expect(findById).toHaveBeenCalledTimes(2); // both asked before either answered
    pending.get(AT_BILLING)?.(Some(escalationAt(AT_BILLING, BILLING)));
    pending.get(AT_TECH)?.(Some(escalationAt(AT_TECH, TECH)));
    expect(await reading).toEqual([AT_TECH, AT_BILLING]);
  });
});
