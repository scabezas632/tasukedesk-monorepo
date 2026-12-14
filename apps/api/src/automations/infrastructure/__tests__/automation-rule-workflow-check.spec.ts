import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAutomationRuleRepository } from '../../../../test/fakes/in-memory-automation-rule.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { AutomationRule } from '../../domain/automation-rule.js';
import type { AutomationRuleDefinition } from '../../domain/automation-rule.js';
import type { AutomationFlow } from '../../domain/automation-status-flow.js';
import { AutomationRuleWorkflowCheck } from '../automation-rule-workflow-check.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const NEW = '00000000-0000-7000-8000-0000000000c1';
const IN_PROGRESS = '00000000-0000-7000-8000-0000000000c2';
const IN_ANALYSIS = '00000000-0000-7000-8000-0000000000c3';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

const flow = (...edges: (readonly [string, string])[]): AutomationFlow => ({
  statuses: [
    { statusId: NEW, category: 'NEW' },
    { statusId: IN_PROGRESS, category: 'OPEN' },
    { statusId: IN_ANALYSIS, category: 'OPEN' },
  ],
  startStatusId: NEW,
  transitions: edges.map(([fromStatusId, toStatusId]) => ({ fromStatusId, toStatusId, asksWhoMoves: false })),
});
/** The example of the ADR: a second edge from the initial status leaves the category with two to choose from. */
const CURRENT = flow([NEW, IN_PROGRESS]);
const DRAFT = flow([NEW, IN_PROGRESS], [NEW, IN_ANALYSIS]);

describe('AutomationRuleWorkflowCheck (ADR-0144 §5: what products asks of the rules before a version of the flow is published)', () => {
  let rules: InMemoryAutomationRuleRepository;
  let check: AutomationRuleWorkflowCheck;

  beforeEach(() => {
    rules = new InMemoryAutomationRuleRepository();
    check = new AutomationRuleWorkflowCheck(rules);
  });
  const rule = async (name: string, actions: AutomationRuleDefinition['actions'], { enabled = true, productId = PRODUCT } = {}): Promise<string> => {
    const created = expectOk(AutomationRule.create({ productId, enabled, name, trigger: { type: 'EVENT', event: 'TICKET_CREATED' }, conditions: { all: [], any: [] }, actions, stopProcessing: false }, ctx()));
    expectOk(await rules.save(created));
    return created.id;
  };

  it('answers the enabled rules of the product that stop changing the status, with their name and the statuses they stop working from', async () => {
    const id = await rule('Urgentes a abierto', [{ type: 'SET_PRIORITY', priority: 'HIGH' }, { type: 'SET_STATUS_CATEGORY', category: 'OPEN' }]);
    expect(await check.listStoppedBy(PRODUCT, CURRENT, DRAFT)).toEqual([{ id, name: 'Urgentes a abierto', statusIds: [NEW] }]);
  });

  it('leaves out a rule that still works, one that is off, one that changes no status and one of another product', async () => {
    await rule('Estado específico', [{ type: 'SET_STATUS', statusId: IN_PROGRESS }]);
    await rule('Apagada', [{ type: 'SET_STATUS_CATEGORY', category: 'OPEN' }], { enabled: false });
    await rule('Prioridad', [{ type: 'SET_PRIORITY', priority: 'HIGH' }]);
    await rule('De otro producto', [{ type: 'SET_STATUS_CATEGORY', category: 'OPEN' }], { productId: OTHER_PRODUCT });
    expect(await check.listStoppedBy(PRODUCT, CURRENT, DRAFT)).toEqual([]);
  });

  it('answers a rule on an exact status whose edge is gone', async () => {
    const id = await rule('A en progreso', [{ type: 'SET_STATUS', statusId: IN_PROGRESS }]);
    expect(await check.listStoppedBy(PRODUCT, CURRENT, flow([NEW, IN_ANALYSIS]))).toEqual([{ id, name: 'A en progreso', statusIds: [NEW] }]);
  });
});
