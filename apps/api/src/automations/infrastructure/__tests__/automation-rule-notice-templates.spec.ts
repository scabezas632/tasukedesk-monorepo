import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryAutomationRuleRepository } from '../../../../test/fakes/in-memory-automation-rule.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { AutomationRule } from '../../domain/automation-rule.js';
import type { AutomationAction } from '../../domain/automation-rule.js';
import { AutomationRuleNoticeTemplates } from '../automation-rule-notice-templates.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
const ctx = () => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });

describe('AutomationRuleNoticeTemplates (ADR-0085 §3: the template of a rule\'s customer notice, when it runs)', () => {
  it('answers the template of an enabled rule of the product that still sends a notice, and nothing otherwise', async () => {
    const rules = new InMemoryAutomationRuleRepository();
    const stored = async (enabled: boolean, actions: AutomationAction[], event: 'TICKET_CREATED' | 'ESCALATION_CREATED' = 'TICKET_CREATED'): Promise<string> => {
      const rule = expectOk(AutomationRule.create({ productId: PRODUCT, enabled, name: 'Acuse', trigger: { type: 'EVENT', event }, conditions: { all: [], any: [] }, actions, stopProcessing: false }, ctx()));
      expectOk(await rules.save(rule));
      return rule.id;
    };
    const notice: AutomationAction = { type: 'SEND_CUSTOMER_NOTICE', template: 'Recibimos {{ticket.number}}' };
    const [on, off, without] = [await stored(true, [notice]), await stored(false, [notice]), await stored(true, [{ type: 'SET_PRIORITY', priority: 'HIGH' }])];
    const templates = new AutomationRuleNoticeTemplates(rules);
    expect((await templates.noticeOf(PRODUCT, on)).unwrap()).toEqual({ template: 'Recibimos {{ticket.number}}', onEscalation: false, byTime: false });
    for (const [productId, ruleId] of [[PRODUCT, off], [PRODUCT, without], [OTHER_PRODUCT, on], [PRODUCT, 'not-an-id']] as const) expect((await templates.noticeOf(productId, ruleId)).isNone()).toBe(true);
  });

  it('tells whether the rule runs on «escalation created», whose notice keeps the guards of ADR-0053 (ADR-0085 §9)', async () => {
    const rules = new InMemoryAutomationRuleRepository();
    const rule = expectOk(AutomationRule.create({ productId: PRODUCT, enabled: true, name: 'Aviso', trigger: { type: 'EVENT', event: 'ESCALATION_CREATED' }, conditions: { all: [], any: [] }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Otro equipo revisa {{ticket.number}}' }], stopProcessing: false }, ctx()));
    expectOk(await rules.save(rule));
    expect((await new AutomationRuleNoticeTemplates(rules).noticeOf(PRODUCT, rule.id)).unwrap()).toEqual({ template: 'Otro equipo revisa {{ticket.number}}', onEscalation: true, byTime: false });
  });

  it('tells a rule by time, whose notice may remind what was already asked (ADR-0145 §3)', async () => {
    const rules = new InMemoryAutomationRuleRepository();
    const trigger = { type: 'TIME' as const, after: { amount: 2, unit: 'DAYS' as const }, status: null };
    const rule = expectOk(AutomationRule.create({ productId: PRODUCT, enabled: true, name: 'Recordatorio', trigger, conditions: { all: [], any: [] }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Nos falta {{ticket.missingFields}}' }], stopProcessing: false }, ctx()));
    expectOk(await rules.save(rule));
    expect((await new AutomationRuleNoticeTemplates(rules).noticeOf(PRODUCT, rule.id)).unwrap()).toEqual({ template: 'Nos falta {{ticket.missingFields}}', onEscalation: false, byTime: true });
  });

  // ADR-0149 §3, golden rule 1: the domain never saves a customer notice on «Se deriva a un equipo»; a stored rule that holds one anyway (edited by hand
  // in the database) sends nothing either, since the notice would tell the customer which internal team the ticket went to.
  it('answers no notice for a rule on «Se deriva a un equipo», even one stored with a notice', async () => {
    const rules = new InMemoryAutomationRuleRepository();
    const rule = expectOk(AutomationRule.create({ productId: PRODUCT, enabled: true, name: 'A TI', trigger: { type: 'EVENT', event: 'ESCALATED_TO_TEAM' }, conditions: { all: [], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: false }, ctx()));
    const tampered = AutomationRule.fromSnapshot({ ...rule.toSnapshot(), actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Lo revisa TI: {{ticket.number}}' }] });
    expectOk(await rules.save(tampered));
    expect((await new AutomationRuleNoticeTemplates(rules).noticeOf(PRODUCT, rule.id)).isNone()).toBe(true);
  });

  // ADR-0151 §3, golden rule 1: likewise for «Se abre una solicitud interna».
  it('answers no notice for a rule on «Se abre una solicitud interna», even one stored with a notice', async () => {
    const rules = new InMemoryAutomationRuleRepository();
    const rule = expectOk(AutomationRule.create({ productId: PRODUCT, enabled: true, name: 'A TI', trigger: { type: 'EVENT', event: 'INTERNAL_REQUEST_OPENED' }, conditions: { all: [], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: false }, ctx()));
    const tampered = AutomationRule.fromSnapshot({ ...rule.toSnapshot(), actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Pedido a TI: {{ticket.number}}' }] });
    expectOk(await rules.save(tampered));
    expect((await new AutomationRuleNoticeTemplates(rules).noticeOf(PRODUCT, rule.id)).isNone()).toBe(true);
  });

  // ADR-0154 §5, golden rule 1: likewise for «Termina el ticket de origen».
  it('answers no notice for a rule on «Termina el ticket de origen», even one stored with a notice', async () => {
    const rules = new InMemoryAutomationRuleRepository();
    const rule = expectOk(AutomationRule.create({ productId: PRODUCT, enabled: true, name: 'Origen', trigger: { type: 'EVENT', event: 'ORIGIN_TICKET_ENDED' }, conditions: { all: [], any: [] }, actions: [{ type: 'SET_PRIORITY', priority: 'HIGH' }], stopProcessing: false }, ctx()));
    const tampered = AutomationRule.fromSnapshot({ ...rule.toSnapshot(), actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'El origen terminó: {{ticket.number}}' }] });
    expectOk(await rules.save(tampered));
    expect((await new AutomationRuleNoticeTemplates(rules).noticeOf(PRODUCT, rule.id)).isNone()).toBe(true);
  });
});
