import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { EscalationPolicy } from '../escalation.policy.js';
import type { EscalationParties } from '../escalation.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const HELP_DESK = '00000000-0000-7000-8000-0000000000c1';
const TECH = '00000000-0000-7000-8000-0000000000c2';
const ADA = '00000000-0000-7000-8000-0000000000e1';

const agent = (role: ProductRole, teamIds: readonly string[]): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: PRODUCT, role }], teamIds });
const escalation: EscalationParties = { productId: PRODUCT, ownerTeamId: HELP_DESK, teamId: TECH, takerId: ADA };
const policy = new EscalationPolicy();

const everything = (actor: ActorRef) => ({
  helpDesk: policy.isHelpDesk(actor, escalation),
  target: policy.isTargetMember(actor, escalation),
  note: policy.canAddNote(actor, escalation),
  resolve: policy.canResolve(actor, escalation),
  assign: policy.canAssign(actor, escalation),
  release: policy.canRelease(actor, escalation),
  read: policy.canRead(actor, escalation),
  queue: policy.canReadQueue(actor, { id: TECH, productId: PRODUCT }),
});
const nothing = { helpDesk: false, target: false, note: false, resolve: false, assign: false, release: false, read: false, queue: false };

/**
 * ADR-0121 §2, §3: a VIEWER reads escalations as an AGENT without a team does (none) and works none of them. A VIEWER never belongs to a team, but the policy does
 * not lean on it: one that data put in the help desk or the target team still reads and works nothing.
 */
describe('EscalationPolicy and the VIEWER role (ADR-0121)', () => {
  it.each<[string, readonly string[]]>([
    ['with no team', []],
    ['in the help desk that owns the ticket', [HELP_DESK]],
    ['in the target team, as its taker', [TECH]],
  ])('a VIEWER %s reads and works no escalation', (_, teamIds) => {
    expect(everything(agent('VIEWER', teamIds))).toEqual(nothing);
  });

  it('keeps an AGENT of the target team, its taker, able to read and work it', () => {
    expect(everything(agent('AGENT', [TECH]))).toEqual({ helpDesk: false, target: true, note: true, resolve: true, assign: true, release: true, read: true, queue: true });
  });

  it('keeps an AGENT without a team out, as before', () => {
    expect(everything(agent('AGENT', []))).toEqual(nothing);
  });
});
