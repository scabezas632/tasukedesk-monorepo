import { DEFAULT_ACKNOWLEDGEMENT_TEMPLATES } from '../../shared/kernel/acknowledgement-template.js';
import { DEFAULT_ESCALATION_NOTICE_TEMPLATES } from '../../shared/kernel/escalation-notice-template.js';
import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import { AutomationEvent } from './automation-rule.js';
import type { AutomationRuleDefinition } from './automation-rule.js';

/** One customer notice of a product as its products context keeps it (ADR-0050 §1, ADR-0053 §1): `null` until an admin configured it, which means off. */
export interface ProductNoticeSetting {
  readonly enabled: boolean;
  /** Parsed by the products context when it was saved (the allowed fields only); `null` when none was saved. */
  readonly template: string | null;
}

/** What the pre-created notice rules of a product are made from: its two old notices and the language its suggested texts are in (ADR-0048 §8). */
export interface ProductCustomerNotices {
  readonly customerLanguage: CustomerLanguage;
  readonly acknowledgement: ProductNoticeSetting | null;
  readonly escalationNotice: ProductNoticeSetting | null;
}

export interface PrecreatedRule {
  readonly enabled: boolean;
  readonly definition: AutomationRuleDefinition;
}

/**
 * Their names are user-facing DATA, seeded in Spanish and editable by the product admin like the example rule and the default statuses: never i18n. The
 * migration of the existing products keeps a frozen copy of both rules.
 */
export const ACKNOWLEDGEMENT_RULE_NAME = 'Acuse de recibo';
export const ESCALATION_NOTICE_RULE_NAME = 'Aviso al derivar';

/** A notice is on only with a template saved, as the old sender read it; a product that never configured one gets the suggested text, off (both are off by default). */
const ruleOf = (setting: ProductNoticeSetting | null, suggested: string, definition: (template: string) => AutomationRuleDefinition): PrecreatedRule => ({
  enabled: setting !== null && setting.enabled && setting.template !== null,
  definition: definition(setting?.template ?? suggested),
});

/**
 * ADR-0085 §9: the acknowledgement of ADR-0050 and the escalation notice of ADR-0053 become ordinary rules of the product, «Ticket creado, canal correo, no
 * dividido → aviso al cliente» and «Derivación creada → aviso al cliente», on or off and with the text the product has. The notice of a rule is a system notice with the allowed
 * fields only (golden rule 1), and the escalation notice's fields never include the team, the reason nor any internal data (`AUTOMATION_NOTICE_FIELDS`).
 */
export function noticeRulesOf(notices: ProductCustomerNotices): { readonly acknowledgement: PrecreatedRule; readonly escalationNotice: PrecreatedRule } {
  return {
    acknowledgement: ruleOf(notices.acknowledgement, DEFAULT_ACKNOWLEDGEMENT_TEMPLATES[notices.customerLanguage], (template) => ({
      name: ACKNOWLEDGEMENT_RULE_NAME,
      trigger: { type: 'EVENT', event: AutomationEvent.TICKET_CREATED },
      // ADR-0050 §4.1, §5: a new e-mail ticket, a follow-up of a closed one included, never a split (its customer sent nothing new). An imported ticket
      // never triggers «ticket created» (ADR-0078 §2).
      conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, { field: 'ORIGIN', operator: 'IS_NOT', value: 'SPLIT' }], any: [] },
      actions: [{ type: 'SEND_CUSTOMER_NOTICE', template }],
      stopProcessing: false,
    })),
    escalationNotice: ruleOf(notices.escalationNotice, DEFAULT_ESCALATION_NOTICE_TEMPLATES[notices.customerLanguage], (template) => ({
      name: ESCALATION_NOTICE_RULE_NAME,
      trigger: { type: 'EVENT', event: AutomationEvent.ESCALATION_CREATED },
      conditions: { all: [], any: [] },
      actions: [{ type: 'SEND_CUSTOMER_NOTICE', template }],
      stopProcessing: false,
    })),
  };
}

/** ADR-0095 sections 6 and 10: user-facing DATA like the names above, seeded in Spanish and editable; the migration keeps a frozen copy. */
export const MOVE_NOTICE_RULE_NAME = 'Aviso al mover';
export const SPLIT_NOTICE_RULE_NAME = 'Aviso al dividir';

/**
 * The suggested texts of «Aviso al mover» in the product's customer language (ADR-0095 section 6): the previous number, the new one and the destination, never
 * the reason, the team nor a note (golden rule 1). Neutral Spanish, never voseo.
 */
export const DEFAULT_MOVE_NOTICE_TEMPLATES: Readonly<Record<CustomerLanguage, string>> = Object.freeze({
  es: 'Hola {{contact.firstName}}: tu consulta {{ticket.previousNumber}} ahora la atiende el equipo de {{product.name}} con el número {{ticket.number}}. Si quieres agregar algo, responde a este correo.',
  en: 'Hello {{contact.firstName}}, your request {{ticket.previousNumber}} is now handled by the {{product.name}} team as ticket {{ticket.number}}. To add anything, reply to this email.',
});

/** The suggested texts of «Aviso al dividir» (ADR-0095 section 10): the original stays open, which the customer is told. */
export const DEFAULT_SPLIT_NOTICE_TEMPLATES: Readonly<Record<CustomerLanguage, string>> = Object.freeze({
  es: 'Hola {{contact.firstName}}: lo que nos contaste en tu consulta {{ticket.previousNumber}} lo atiende ahora el equipo de {{product.name}} con el número {{ticket.number}}. Tu consulta {{ticket.previousNumber}} sigue abierta.',
  en: 'Hello {{contact.firstName}}, what you told us in your request {{ticket.previousNumber}} is now handled by the {{product.name}} team as ticket {{ticket.number}}. Your request {{ticket.previousNumber}} stays open.',
});

const productChangeRuleOf = (name: string, event: AutomationEvent, template: string): PrecreatedRule => ({
  enabled: true,
  definition: { name, trigger: { type: 'EVENT', event }, conditions: { all: [], any: [] }, actions: [{ type: 'SEND_CUSTOMER_NOTICE', template }], stopProcessing: false },
});

/**
 * ADR-0095 sections 6 and 10: «Ticket creado por un movimiento → aviso al cliente» and «Ticket creado por una división desde otro producto → aviso al cliente»,
 * ON, with the suggested text in the product's customer language. No condition: only an e-mail ticket gets a notice at all (`NOT_EMAIL` otherwise).
 */
export function productChangeNoticeRulesOf(language: CustomerLanguage): { readonly moveNotice: PrecreatedRule; readonly splitNotice: PrecreatedRule } {
  return {
    moveNotice: productChangeRuleOf(MOVE_NOTICE_RULE_NAME, AutomationEvent.TICKET_CREATED_BY_MOVE, DEFAULT_MOVE_NOTICE_TEMPLATES[language]),
    splitNotice: productChangeRuleOf(SPLIT_NOTICE_RULE_NAME, AutomationEvent.TICKET_CREATED_BY_SPLIT_TO_PRODUCT, DEFAULT_SPLIT_NOTICE_TEMPLATES[language]),
  };
}

/** The pre-created notice rules of one product, by what they replace. */
export interface SeededNoticeRules {
  readonly acknowledgementRuleId: string;
  readonly escalationNoticeRuleId: string;
}

/**
 * The `automation_notice_rule_seeds` collection: the products that got their pre-created notice rules (ADR-0085 §9), one mark per product, apart from the
 * example's (an existing product already has that one). The mark outlives the rules, so a rule an admin deleted is never seeded again, whether by the handler
 * of a new product or by the migration of the existing ones.
 */
export interface AutomationNoticeRuleSeeds {
  isSeeded(productId: string): Promise<boolean>;
  /** Marks the product as seeded with its notice rules. A second mark of the product is a fault (the unique id), which rolls its unit of work back. */
  markSeeded(productId: string, rules: SeededNoticeRules, at: Date): Promise<void>;
  /** The notice rules the product was seeded with (deleted or not since); `undefined` for a product not seeded, or still half way through the migration. */
  seededRulesOf(productId: string): Promise<SeededNoticeRules | undefined>;
  /** ADR-0095: whether the product's mark names its «Aviso al mover» and «Aviso al dividir» (deleted or not since, or half way through the migration). */
  hasProductChangeRules(productId: string): Promise<boolean>;
  /** Adds them to the product's mark. A product without a mark, or whose mark names them already, is a fault, which rolls its unit of work back. */
  markProductChangeSeeded(productId: string, rules: ProductChangeNoticeRules, at: Date): Promise<void>;
}

/** The pre-created notices of a move and of a split into another product (ADR-0095 sections 6 and 10), added to the product's mark. */
export interface ProductChangeNoticeRules {
  readonly moveNoticeRuleId: string;
  readonly splitNoticeRuleId: string;
}
