import { beforeEach, describe, expect, it } from 'vitest';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { ProductAdministrationNotAllowedError } from '../../../shared/kernel/product-access.errors.js';
import { ProductConfigurationPolicy } from '../../../shared/kernel/product-configuration.policy.js';
import { None, Some } from '../../../shared/kernel/result.js';
import { ProductNotFoundError } from '../../../products/domain/product.errors.js';
import { InvalidAutomationRuleError } from '../../domain/automation-rule.errors.js';
import type { AutomationFlow } from '../../domain/automation-status-flow.js';
import type { AutomationStatusScope } from '../../domain/automation-rule.js';
import { CheckStatusAction } from '../check-status-action.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const GONE = '00000000-0000-7000-8000-0000000000ac';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const REVIEW = '00000000-0000-7000-8000-0000000000c1';
const IN_PROGRESS = '00000000-0000-7000-8000-0000000000c2';
const IN_ANALYSIS = '00000000-0000-7000-8000-0000000000c3';

const FLOW: AutomationFlow = {
  statuses: [
    { statusId: REVIEW, category: 'ON_HOLD' },
    { statusId: IN_PROGRESS, category: 'OPEN' },
    { statusId: IN_ANALYSIS, category: 'OPEN' },
  ],
  startStatusId: REVIEW,
  transitions: [
    { fromStatusId: REVIEW, toStatusId: IN_PROGRESS, asksWhoMoves: false },
    { fromStatusId: REVIEW, toStatusId: IN_ANALYSIS, asksWhoMoves: true },
  ],
};
const agent = (role: ProductRole | null, productId = PRODUCT, tenantAdmin = false): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin, memberships: role === null ? [] : [{ productId, role }], teamIds: [] });
const scope = (action: AutomationStatusScope['action']): AutomationStatusScope => ({ trigger: { type: 'EVENT', event: 'CUSTOMER_REPLIED' }, conditions: { all: [{ field: 'STATUS', operator: 'IS', value: REVIEW }], any: [] }, action });

describe('CheckStatusAction (ADR-0144 §4: whether the status action of a rule works in the current version of the flow)', () => {
  let asked: string[];
  let check: CheckStatusAction;

  beforeEach(() => {
    asked = [];
    check = new CheckStatusAction({
      policy: new ProductConfigurationPolicy(),
      products: {
        productExists: (productId) => Promise.resolve(productId !== GONE),
        flowOf: (productId) => {
          asked.push(productId);
          return Promise.resolve(productId === PRODUCT ? Some(FLOW) : None);
        },
      },
    });
  });

  it.each<[string, AutomationStatusScope['action'], object]>([
    ['an exact status it reaches', { type: 'SET_STATUS', statusId: IN_PROGRESS }, { works: true, reason: null }],
    ['an exact status whose edge asks who moves', { type: 'SET_STATUS', statusId: IN_ANALYSIS }, { works: false, reason: 'TRANSITION_HAS_CONDITIONS' }],
    ['a category with several edges to it', { type: 'SET_STATUS_CATEGORY', category: 'OPEN' }, { works: false, reason: 'SEVERAL_TRANSITIONS' }],
    ['a category without an edge to it', { type: 'SET_STATUS_CATEGORY', category: 'SOLVED' }, { works: false, reason: 'NO_TRANSITION' }],
  ])('answers for %s', async (_, action, answer) => {
    expect(expectOk(await check.execute({ actor: agent('PRODUCT_ADMIN'), productId: PRODUCT, scope: scope(action) }))).toEqual(answer);
  });

  it('finds the product by any spelling of its id', async () => {
    expectOk(await check.execute({ actor: agent('PRODUCT_ADMIN'), productId: PRODUCT.toUpperCase(), scope: scope({ type: 'SET_STATUS', statusId: IN_PROGRESS }) }));
    expect(asked).toEqual([PRODUCT]);
  });

  it.each<[string, ActorRef]>([
    ['a SUPERVISOR', agent('SUPERVISOR')],
    ['an AGENT', agent('AGENT')],
    ['a VIEWER', agent('VIEWER')],
    ['an admin of another product', agent('PRODUCT_ADMIN', OTHER_PRODUCT)],
    ['the platform admin without a membership', agent(null, PRODUCT, true)],
  ])('refuses %s, reading nothing', async (_, actor) => {
    expectErr(await check.execute({ actor, productId: PRODUCT, scope: scope({ type: 'SET_STATUS', statusId: IN_PROGRESS }) }), ProductAdministrationNotAllowedError);
    expect(asked).toEqual([]);
  });

  it('answers a product the organization does not have, or one without a flow, as not found', async () => {
    const action = { type: 'SET_STATUS', statusId: IN_PROGRESS } as const;
    expectErr(await check.execute({ actor: agent('PRODUCT_ADMIN', GONE), productId: GONE, scope: scope(action) }), ProductNotFoundError);
    expectErr(await check.execute({ actor: agent('PRODUCT_ADMIN', OTHER_PRODUCT), productId: OTHER_PRODUCT, scope: scope(action) }), ProductNotFoundError);
  });

  it('refuses parts no rule could have, as saving the rule does', async () => {
    const error = expectErr(await check.execute({ actor: agent('PRODUCT_ADMIN'), productId: PRODUCT, scope: scope({ type: 'SET_STATUS', statusId: 'En progreso' }) }), InvalidAutomationRuleError);
    expect(error.problemField).toEqual({ field: 'actions', reason: 'INVALID' });
  });
});
