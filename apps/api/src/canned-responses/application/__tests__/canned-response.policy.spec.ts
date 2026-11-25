import { describe, expect, it } from 'vitest';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import type { CannedResponseOwner } from '../../domain/canned-response.js';
import { CannedResponsePolicy } from '../canned-response.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const TEAM = '00000000-0000-7000-8000-0000000000b1';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';

const agent = (role: ProductRole | null, teamIds: readonly string[] = [], productId = PRODUCT, agentId = ADA): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds,
});

const PRODUCT_SCOPE: CannedResponseOwner = { scope: 'PRODUCT' };
const TEAM_SCOPE: CannedResponseOwner = { scope: 'TEAM', teamId: TEAM };
const ADA_SCOPE: CannedResponseOwner = { scope: 'PERSONAL', agentId: ADA };

const policy = new CannedResponsePolicy();

/** ADR-0080 §2: who uses and who manages each scope. Roles and teams come from Tasuke (golden rule 9). */
describe('CannedResponsePolicy', () => {
  it.each<[string, ActorRef, CannedResponseOwner, boolean, boolean]>([
    ['a PRODUCT_ADMIN, a product reply', agent('PRODUCT_ADMIN'), PRODUCT_SCOPE, true, true],
    ['a SUPERVISOR, a product reply', agent('SUPERVISOR'), PRODUCT_SCOPE, true, false],
    ['an AGENT, a product reply', agent('AGENT'), PRODUCT_SCOPE, true, false],
    ['an agent of another product, a product reply', agent('PRODUCT_ADMIN', [], OTHER_PRODUCT), PRODUCT_SCOPE, false, false],
    ['a tenant admin without a role, a product reply', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: true, memberships: [], teamIds: [] }, PRODUCT_SCOPE, false, false],
    ['an AGENT member of the team, a team reply', agent('AGENT', [TEAM]), TEAM_SCOPE, true, true],
    ['a PRODUCT_ADMIN outside the team, a team reply', agent('PRODUCT_ADMIN'), TEAM_SCOPE, true, true],
    ['a SUPERVISOR outside the team, a team reply', agent('SUPERVISOR'), TEAM_SCOPE, false, false],
    ['an AGENT outside the team, a team reply', agent('AGENT'), TEAM_SCOPE, false, false],
    ['a team member with a role in another product only, a team reply', agent('AGENT', [TEAM], OTHER_PRODUCT), TEAM_SCOPE, false, false],
    ['the owner, a personal reply', agent('AGENT'), ADA_SCOPE, true, true],
    // ADR-0121 §3: a VIEWER never sees, uses or manages a quick reply, whatever its scope or teams
    ['a VIEWER, a product reply', agent('VIEWER'), PRODUCT_SCOPE, false, false],
    ['a VIEWER in the team, a team reply', agent('VIEWER', [TEAM]), TEAM_SCOPE, false, false],
    ['a VIEWER, its own personal reply', agent('VIEWER'), ADA_SCOPE, false, false],
    ['the owner without a role in the product any more, a personal reply', agent(null), ADA_SCOPE, false, false],
    ['a PRODUCT_ADMIN, someone else\'s personal reply', agent('PRODUCT_ADMIN', [TEAM], PRODUCT, GRACE), ADA_SCOPE, false, false],
    ['a tenant admin, someone else\'s personal reply', { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: GRACE, tenantAdmin: true, memberships: [{ productId: PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] }, ADA_SCOPE, false, false],
  ])('%s: sees %s, manages %s', (_, actor, owner, sees, manages) => {
    expect(policy.canSee(actor, PRODUCT, owner)).toBe(sees);
    expect(policy.canManage(actor, PRODUCT, owner)).toBe(manages);
  });

  // ADR-0080 §2, §6: who is OFFERED a reply in a composer. Managing a team's replies is not using them: the PRODUCT_ADMIN outside the team is not offered them.
  it.each<[string, ActorRef, CannedResponseOwner, boolean]>([
    ['an AGENT, a product reply', agent('AGENT'), PRODUCT_SCOPE, true],
    ['an agent of another product, a product reply', agent('PRODUCT_ADMIN', [], OTHER_PRODUCT), PRODUCT_SCOPE, false],
    ['an AGENT member of the team, a team reply', agent('AGENT', [TEAM]), TEAM_SCOPE, true],
    ['a PRODUCT_ADMIN outside the team, a team reply', agent('PRODUCT_ADMIN'), TEAM_SCOPE, false],
    ['a team member with a role in another product only, a team reply', agent('AGENT', [TEAM], OTHER_PRODUCT), TEAM_SCOPE, false],
    ['the owner, a personal reply', agent('AGENT'), ADA_SCOPE, true],
    ['a VIEWER, a product reply (ADR-0121)', agent('VIEWER'), PRODUCT_SCOPE, false],
    ['a VIEWER in the team, a team reply (ADR-0121)', agent('VIEWER', [TEAM]), TEAM_SCOPE, false],
    ['a VIEWER, its own personal reply (ADR-0121)', agent('VIEWER'), ADA_SCOPE, false],
    ['the owner without a role in the product any more, a personal reply', agent(null), ADA_SCOPE, false],
    ['a PRODUCT_ADMIN, someone else\'s personal reply', agent('PRODUCT_ADMIN', [TEAM], PRODUCT, GRACE), ADA_SCOPE, false],
  ])('%s: uses it %s', (_, actor, owner, uses) => {
    expect(policy.canUse(actor, PRODUCT, owner)).toBe(uses);
  });

  it.each<[string, ActorRef]>([
    ['a customer', { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ADA, productId: PRODUCT, companyScope: false }],
    ['a product API key', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: ADA, scopes: ['tickets:create'] }],
    ['the system', { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' }],
  ])('never lets %s see or manage a quick reply', (_, actor) => {
    for (const owner of [PRODUCT_SCOPE, TEAM_SCOPE, ADA_SCOPE]) {
      expect(policy.canSee(actor, PRODUCT, owner)).toBe(false);
      expect(policy.canManage(actor, PRODUCT, owner)).toBe(false);
      expect(policy.canUse(actor, PRODUCT, owner)).toBe(false);
    }
  });
});
