import { describe, expect, it } from 'vitest';
import type { EscalationTeam, EscalationTeamDirectory } from '../../../escalations/application/ports/escalation-team.directory.js';
import type { AgentProductAccessQuery } from '../../../products/application/ports/agent-product-access.query.js';
import type { ProductRole } from '../../../shared/kernel/actor-ref.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { TeamHelpDeskSupervisors } from '../team-help-desk-supervisors.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000e1';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000e2';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const [ADA, SAM, GRACE, LIN] = ['a1', 'a2', 'a3', 'a4'].map((n) => `00000000-0000-7000-8000-0000000000${n}`) as [string, string, string, string];

const teams: EscalationTeamDirectory = {
  find: (teamId: string): Promise<Option<EscalationTeam>> =>
    Promise.resolve(teamId === HELP_DESK ? Some({ id: HELP_DESK, productId: PRODUCT, level: 1, memberIds: [ADA, SAM, GRACE, LIN] }) : None),
};
const roles: Record<string, ProductRole> = { [ADA]: 'AGENT', [SAM]: 'SUPERVISOR', [GRACE]: 'PRODUCT_ADMIN' }; // LIN: no role any more
const access: AgentProductAccessQuery = {
  roleIn: (agentId: string, productId: string): Promise<Option<ProductRole>> => Promise.resolve(productId === PRODUCT && roles[agentId] !== undefined ? Some(roles[agentId]) : None),
};

/** ADR-0058 §5, ADR-0025: who supervises the help desk of a ticket nobody has: its members with SUPERVISOR or above in the product, as Tasuke Desk holds them. */
describe('TeamHelpDeskSupervisors', () => {
  const supervisors = new TeamHelpDeskSupervisors(teams, access);

  it('answers the members of the team with SUPERVISOR or above in its product, never a plain agent or a member without a role', async () => {
    expect(await supervisors.supervisorsOf(HELP_DESK, PRODUCT)).toEqual([SAM, GRACE]);
  });

  it('answers nobody for a team it does not know, or one of another product', async () => {
    expect(await supervisors.supervisorsOf('00000000-0000-7000-8000-0000000000b9', PRODUCT)).toEqual([]);
    expect(await supervisors.supervisorsOf(HELP_DESK, OTHER_PRODUCT)).toEqual([]);
  });
});
