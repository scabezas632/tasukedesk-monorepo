import { describe, expect, it } from 'vitest';
import { DEFAULT_ACKNOWLEDGEMENT_TEMPLATES } from '../../../shared/kernel/acknowledgement-template.js';
import { DEFAULT_ESCALATION_NOTICE_TEMPLATES } from '../../../shared/kernel/escalation-notice-template.js';
import { matchesConditions } from '../automation-conditions.js';
import type { AutomationTicketFacts } from '../automation-conditions.js';
import { DEFAULT_MOVE_NOTICE_TEMPLATES, DEFAULT_SPLIT_NOTICE_TEMPLATES, noticeRulesOf, productChangeNoticeRulesOf } from '../automation-notice-rules.js';
import { AutomationRule } from '../automation-rule.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { ProductCustomerNotices } from '../automation-notice-rules.js';

const UNCONFIGURED: ProductCustomerNotices = { customerLanguage: 'es', acknowledgement: null, escalationNotice: null };

describe('noticeRulesOf (ADR-0085 §9: the acknowledgement and the escalation notice become pre-created rules)', () => {
  it('turns the acknowledgement into «Ticket creado, canal correo → aviso al cliente» with the product\'s text and switch', () => {
    const { acknowledgement } = noticeRulesOf({ ...UNCONFIGURED, acknowledgement: { enabled: true, template: 'Ticket {{ticket.number}}: {{ticket.subject}}' } });
    expect(acknowledgement).toEqual({
      enabled: true,
      definition: {
        name: 'Acuse de recibo',
        trigger: { type: 'EVENT', event: 'TICKET_CREATED' },
        conditions: { all: [{ field: 'CHANNEL', operator: 'IS', value: 'EMAIL' }, { field: 'ORIGIN', operator: 'IS_NOT', value: 'SPLIT' }], any: [] },
        actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Ticket {{ticket.number}}: {{ticket.subject}}' }],
        stopProcessing: false,
      },
    });
  });

  it('acknowledges what the old acknowledgement did: a new e-mail ticket and the follow-up of a closed one, never a split (ADR-0050 §4.1, §5)', () => {
    const { conditions } = noticeRulesOf(UNCONFIGURED).acknowledgement.definition;
    const facts = (channel: AutomationTicketFacts['channel'], origin: AutomationTicketFacts['origin']): AutomationTicketFacts => ({
      ticketId: 't', productId: 'p', channel, origin, topicId: null, priority: 'NORMAL', assigneeId: null, ownerTeamId: 'team', companyId: null, statusId: 's',
      statusCategory: 'NEW', sla: { FIRST_RESPONSE: null, RESOLUTION: null }, statusEnteredAt: new Date(0), tagIds: [], companyTagIds: [], aliasId: null, customFields: [], customerRequiredFields: 'COMPLETE',
    });
    expect([facts('EMAIL', 'NEW'), facts('EMAIL', 'FOLLOW_UP'), facts('EMAIL', 'SPLIT'), facts('WEB', 'NEW')].map((ticket) => matchesConditions(conditions, ticket))).toEqual([true, true, false, false]);
  });

  it('turns the escalation notice into «Derivación creada → aviso al cliente» with the product\'s text and switch', () => {
    const { escalationNotice } = noticeRulesOf({ ...UNCONFIGURED, escalationNotice: { enabled: true, template: 'Hola {{contact.firstName}}' } });
    expect(escalationNotice).toEqual({
      enabled: true,
      definition: {
        name: 'Aviso al derivar',
        trigger: { type: 'EVENT', event: 'ESCALATION_CREATED' },
        conditions: { all: [], any: [] },
        actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Hola {{contact.firstName}}' }],
        stopProcessing: false,
      },
    });
  });

  it('keeps a notice the product turned off disabled, with the text it saved', () => {
    const rules = noticeRulesOf({ ...UNCONFIGURED, acknowledgement: { enabled: false, template: 'Guardado' }, escalationNotice: { enabled: false, template: 'También' } });
    expect(rules.acknowledgement).toMatchObject({ enabled: false, definition: { actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'Guardado' }] } });
    expect(rules.escalationNotice).toMatchObject({ enabled: false, definition: { actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: 'También' }] } });
  });

  it.each(['es', 'en'] as const)('gives a product that never configured them (off by default, ADR-0050 §1, ADR-0053 §1) disabled rules with the suggested text in %s', (customerLanguage) => {
    const rules = noticeRulesOf({ customerLanguage, acknowledgement: null, escalationNotice: { enabled: false, template: null } });
    expect(rules.acknowledgement).toMatchObject({ enabled: false, definition: { actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_ACKNOWLEDGEMENT_TEMPLATES[customerLanguage] }] } });
    expect(rules.escalationNotice).toMatchObject({ enabled: false, definition: { actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_ESCALATION_NOTICE_TEMPLATES[customerLanguage] }] } });
  });
});

describe('productChangeNoticeRulesOf (ADR-0095 sections 6 and 10: «Aviso al mover» and «Aviso al dividir»)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());

  it.each(['es', 'en'] as const)('makes both rules ON, with no condition, one notice each with the suggested text in %s', (language) => {
    const { moveNotice, splitNotice } = productChangeNoticeRulesOf(language);
    expect(moveNotice).toEqual({
      enabled: true,
      definition: {
        name: 'Aviso al mover',
        trigger: { type: 'EVENT', event: 'TICKET_CREATED_BY_MOVE' },
        conditions: { all: [], any: [] },
        actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_MOVE_NOTICE_TEMPLATES[language] }],
        stopProcessing: false,
      },
    });
    expect(splitNotice).toEqual({
      enabled: true,
      definition: {
        name: 'Aviso al dividir',
        trigger: { type: 'EVENT', event: 'TICKET_CREATED_BY_SPLIT_TO_PRODUCT' },
        conditions: { all: [], any: [] },
        actions: [{ type: 'SEND_CUSTOMER_NOTICE', template: DEFAULT_SPLIT_NOTICE_TEMPLATES[language] }],
        stopProcessing: false,
      },
    });
  });

  it('suggests the texts of the ADR in Spanish, naming the previous and the new number, never a reason, a team or a note', () => {
    expect(DEFAULT_MOVE_NOTICE_TEMPLATES.es).toBe(
      'Hola {{contact.firstName}}: tu consulta {{ticket.previousNumber}} ahora la atiende el equipo de {{product.name}} con el número {{ticket.number}}. Si quieres agregar algo, responde a este correo.',
    );
    expect(DEFAULT_SPLIT_NOTICE_TEMPLATES.es).toBe(
      'Hola {{contact.firstName}}: lo que nos contaste en tu consulta {{ticket.previousNumber}} lo atiende ahora el equipo de {{product.name}} con el número {{ticket.number}}. Tu consulta {{ticket.previousNumber}} sigue abierta.',
    );
  });

  it.each(['es', 'en'] as const)('makes rules the domain accepts, with the allowed fields only (%s)', (language) => {
    const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
    for (const rule of Object.values(productChangeNoticeRulesOf(language))) {
      expect(AutomationRule.create({ productId: '00000000-0000-7000-8000-0000000000aa', enabled: rule.enabled, ...rule.definition }, ctx).isOk()).toBe(true);
    }
  });
});
