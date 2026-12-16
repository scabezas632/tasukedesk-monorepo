import { None, Some } from '../../shared/kernel/result.js';
import type { Option } from '../../shared/kernel/result.js';
import type { AutomationNoticeTemplateDirectory, AutomationRuleNotice } from '../../ticketing/application/ports/automation-notice-template.directory.js';
import { AutomationEvent, isEscalatedToTeam, isInternalRequestOpened, isOriginTicketEnded } from '../domain/automation-rule.js';
import type { AutomationRuleRepository } from '../domain/automation-rule.repository.js';

/**
 * Implements ticketing's port (ADR-0085 §3, §9): the customer notice of a rule of THE product and whether the rule runs on «escalation created» or by time, read when
 * the notice runs, while the rule is on and still holds the notice. A rule turned off, edited without it or deleted since its run sends nothing.
 */
export class AutomationRuleNoticeTemplates implements AutomationNoticeTemplateDirectory {
  constructor(private readonly rules: AutomationRuleRepository) {}

  async noticeOf(productId: string, ruleId: string): Promise<Option<AutomationRuleNotice>> {
    const found = await this.rules.findById(ruleId);
    if (found.isNone()) return None;
    const rule = found.unwrap();
    if (rule.productId !== productId || !rule.enabled) return None;
    // ADR-0149 §3, golden rule 1: never on «Se deriva a un equipo», which the domain refuses to save with a notice; this guards a rule stored by other means.
    if (isEscalatedToTeam(rule.trigger)) return None;
    // ADR-0151 §3, golden rule 1: nor on «Se abre una solicitud interna», for the same reason.
    if (isInternalRequestOpened(rule.trigger)) return None;
    // ADR-0154 §5, golden rule 1: nor on «Termina el ticket de origen», for the same reason.
    if (isOriginTicketEnded(rule.trigger)) return None;
    // A rule holds one customer notice at most: the domain refuses a second one as DUPLICATE when it is saved (`SINGLE_ACTIONS`).
    const notice = rule.actions.find((action) => action.type === 'SEND_CUSTOMER_NOTICE');
    if (notice === undefined) return None;
    return Some({ template: notice.template, onEscalation: rule.trigger.type === 'EVENT' && rule.trigger.event === AutomationEvent.ESCALATION_CREATED, byTime: rule.trigger.type === 'TIME' });
  }
}
