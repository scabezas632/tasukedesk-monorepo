import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { Product } from '../product.js';
import { InvalidSatisfactionSurveySettingsError, SatisfactionReasonRemovalNotAllowedError } from '../product.errors.js';

const REASON_A = '00000000-0000-7000-8000-0000000000c5';
const REASON_B = '00000000-0000-7000-8000-0000000000c6';
const ctx = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator()).create({
  actor: { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin: false, memberships: [], teamIds: [] },
});
const product = (): Product => {
  const created = expectOk(Product.create({ name: 'Acme', prefix: 'ACM', timeZone: 'America/Santiago' }, ctx));
  created.acknowledgeEvents(created.peekEvents());
  return created;
};

const ids = (count: number): string[] => Array.from({ length: count }, (_, i) => `00000000-0000-7000-8000-${(0xe000 + i).toString(16).padStart(12, '0')}`);
const COMPANY = '00000000-0000-7000-8000-0000000000a1';
const TOPIC = '00000000-0000-7000-8000-0000000000f1';

const template = 'Rate us: {{survey.link}} for {{ticket.number}} ({{product.name}}, {{contact.firstName}})';

const validInput = (overrides: Partial<Parameters<Product['configureSatisfactionSurvey']>[0]> = {}) => ({
  enabled: false,
  delayHours: 24,
  frequencyCapDays: 7,
  scale: SatisfactionScale.THUMBS,
  lowRatingReasons: [],
  lowRatingBellEnabled: true,
  template: null as string | null,
  ...overrides,
});

describe('the satisfaction survey settings of a product (ADR-0086 §1)', () => {
  it('reads off by default with no stored configuration', () => {
    expect(product().satisfactionSurvey.enabled).toBe(false);
    expect(product().toSnapshot().satisfactionSurvey).toBeNull();
  });

  it('keeps a valid configuration and records that it changed, never the text', () => {
    const p = product();
    expectOk(p.configureSatisfactionSurvey(validInput({ enabled: true, template }), ctx));
    expect(p.satisfactionSurvey).toMatchObject({ enabled: true, template, scale: SatisfactionScale.THUMBS });
    expect(p.peekEvents().map((e) => e.type)).toEqual(['products.satisfaction-survey-configured']);
  });

  it('cannot be turned on without a template that includes survey.link', () => {
    const p = product();
    const required = expectErr(p.configureSatisfactionSurvey(validInput({ enabled: true, template: null }), ctx), InvalidSatisfactionSurveySettingsError);
    expect([required.field, required.reason]).toEqual(['template', 'TEMPLATE_REQUIRED']);
    const missingLink = expectErr(p.configureSatisfactionSurvey(validInput({ enabled: true, template: 'Hi {{ticket.number}}' }), ctx), InvalidSatisfactionSurveySettingsError);
    expect([missingLink.field, missingLink.reason]).toEqual(['template', 'SURVEY_LINK_REQUIRED']);
  });

  it.each([
    ['delay out of range', { delayHours: 0 }, 'delayHours', 'INVALID_DELAY'],
    ['delay above the cap', { delayHours: 24 * 30 + 1 }, 'delayHours', 'INVALID_DELAY'],
    ['frequency cap out of range', { frequencyCapDays: -1 }, 'frequencyCapDays', 'INVALID_FREQUENCY_CAP'],
    ['frequency cap above the cap', { frequencyCapDays: 366 }, 'frequencyCapDays', 'INVALID_FREQUENCY_CAP'],
    ['unknown scale', { scale: 'STARS' }, 'scale', 'INVALID_SCALE'],
    ['duplicate reason ids', { lowRatingReasons: [{ id: REASON_A, text: 'A' }, { id: REASON_A, text: 'B' }] }, 'lowRatingReasons', 'INVALID_REASON'],
    [
      'too many low-rating reasons',
      {
        lowRatingReasons: Array.from({ length: 21 }, (_, i) => ({
          id: `00000000-0000-7000-8000-${(0xc700 + i).toString(16).padStart(12, '0')}`,
          text: `R${i}`,
        })),
      },
      'lowRatingReasons',
      'TOO_MANY_REASONS',
    ],
    ['reason text too long', { lowRatingReasons: [{ id: REASON_A, text: 'x'.repeat(121) }] }, 'lowRatingReasons', 'INVALID_REASON'],
    ['reason id not a uuid', { lowRatingReasons: [{ id: 'not-a-uuid', text: 'Slow' }] }, 'lowRatingReasons', 'INVALID_REASON'],
    ['unknown minimum role for the report', { reportMinimumRole: 'TENANT_ADMIN' }, 'reportMinimumRole', 'INVALID_REPORT_MINIMUM_ROLE'],
    ['excluded company not a uuid', { excludedCompanyIds: ['acme'] }, 'excludedCompanyIds', 'INVALID_EXCLUDED_COMPANY'],
    ['too many excluded companies', { excludedCompanyIds: ids(101) }, 'excludedCompanyIds', 'TOO_MANY_EXCLUDED_COMPANIES'],
    ['excluded topic not a uuid', { excludedTopicIds: ['billing'] }, 'excludedTopicIds', 'INVALID_EXCLUDED_TOPIC'],
    ['too many excluded topics', { excludedTopicIds: ids(101) }, 'excludedTopicIds', 'TOO_MANY_EXCLUDED_TOPICS'],
  ])('refuses %s', (_, overrides, field, reason) => {
    const p = product();
    const refused = expectErr(p.configureSatisfactionSurvey(validInput(overrides), ctx), InvalidSatisfactionSurveySettingsError);
    expect([refused.field, refused.reason]).toEqual([field, reason]);
  });

  it('records nothing when the same configuration is saved again', () => {
    const p = product();
    expectOk(p.configureSatisfactionSurvey(validInput({ enabled: true, template }), ctx));
    p.acknowledgeEvents(p.peekEvents());
    expectOk(p.configureSatisfactionSurvey(validInput({ enabled: true, template }), ctx));
    expect(p.peekEvents()).toEqual([]);
  });

  it('shows the CSAT report to PRODUCT_ADMIN only by default (ADR-0089 §3)', () => {
    expect(product().satisfactionSurvey.reportMinimumRole).toBe('PRODUCT_ADMIN');
  });

  it.each(['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] as const)('keeps %s as the minimum role that sees the report', (role) => {
    const p = product();
    expectOk(p.configureSatisfactionSurvey(validInput({ reportMinimumRole: role }), ctx));
    expect(p.satisfactionSurvey.reportMinimumRole).toBe(role);
  });

  it('keeps the current minimum role when the input leaves it out, recording nothing new', () => {
    const p = product();
    expectOk(p.configureSatisfactionSurvey(validInput({ reportMinimumRole: 'SUPERVISOR' }), ctx));
    p.acknowledgeEvents(p.peekEvents());
    expectOk(p.configureSatisfactionSurvey(validInput(), ctx));
    expect(p.satisfactionSurvey.reportMinimumRole).toBe('SUPERVISOR');
    expect(p.peekEvents()).toEqual([]);
  });
});

const reasonId = (i: number): string => `00000000-0000-7000-8000-${(0xd000 + i).toString(16).padStart(12, '0')}`;
const reasons = (count: number, archived: boolean, offset = 0) => Array.from({ length: count }, (_, i) => ({ id: reasonId(offset + i), text: `R${offset + i}`, archived }));

describe('archivable low-rating reasons (ADR-0089 §2)', () => {
  it('stores a new reason as active', () => {
    const p = product();
    expectOk(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: [{ id: REASON_A, text: 'Slow' }] }), ctx));
    expect(p.satisfactionSurvey.lowRatingReasons).toEqual([{ id: REASON_A, text: 'Slow', archived: false }]);
  });

  it('refuses to drop a stored reason, changing and recording nothing', () => {
    const p = product();
    expectOk(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: [{ id: REASON_A, text: 'Slow' }, { id: REASON_B, text: 'Rude' }] }), ctx));
    p.acknowledgeEvents(p.peekEvents());
    const refused = expectErr(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: [{ id: REASON_B, text: 'Rude' }] }), ctx), SatisfactionReasonRemovalNotAllowedError);
    expect(refused.code).toBe('SATISFACTION_REASON_REMOVAL_NOT_ALLOWED');
    expect(p.satisfactionSurvey.lowRatingReasons.map((r) => r.id)).toEqual([REASON_A, REASON_B]);
    expect(p.peekEvents()).toEqual([]);
  });

  it('archives a reason and brings it back, recording each change', () => {
    const p = product();
    expectOk(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: [{ id: REASON_A, text: 'Slow' }] }), ctx));
    p.acknowledgeEvents(p.peekEvents());
    expectOk(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: [{ id: REASON_A, text: 'Slow', archived: true }] }), ctx));
    expect(p.satisfactionSurvey.lowRatingReasons).toEqual([{ id: REASON_A, text: 'Slow', archived: true }]);
    expect(p.peekEvents().map((e) => e.type)).toEqual(['products.satisfaction-survey-configured']);
    p.acknowledgeEvents(p.peekEvents());
    expectOk(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: [{ id: REASON_A, text: 'Slow', archived: false }] }), ctx));
    expect(p.satisfactionSurvey.lowRatingReasons).toEqual([{ id: REASON_A, text: 'Slow', archived: false }]);
  });

  it('keeps the archived mark of a stored reason when the input leaves it out', () => {
    const p = product();
    expectOk(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: [{ id: REASON_A, text: 'Slow', archived: true }] }), ctx));
    p.acknowledgeEvents(p.peekEvents());
    expectOk(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: [{ id: REASON_A, text: 'Slow' }] }), ctx));
    expect(p.satisfactionSurvey.lowRatingReasons).toEqual([{ id: REASON_A, text: 'Slow', archived: true }]);
    expect(p.peekEvents()).toEqual([]);
  });

  it('renames an archived reason, the name the report shows', () => {
    const p = product();
    expectOk(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: [{ id: REASON_A, text: 'Slow', archived: true }] }), ctx));
    expectOk(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: [{ id: REASON_A, text: 'Too slow', archived: true }] }), ctx));
    expect(p.satisfactionSurvey.lowRatingReasons).toEqual([{ id: REASON_A, text: 'Too slow', archived: true }]);
  });

  it('counts only the active reasons against the limit of 20', () => {
    const p = product();
    expectOk(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: [...reasons(20, false), ...reasons(30, true, 20)] }), ctx));
    expect(p.satisfactionSurvey.lowRatingReasons).toHaveLength(50);
    const refused = expectErr(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: [...reasons(21, false), ...reasons(29, true, 21)] }), ctx), InvalidSatisfactionSurveySettingsError);
    expect([refused.field, refused.reason]).toEqual(['lowRatingReasons', 'TOO_MANY_REASONS']);
  });

  it('bounds the whole list, archived included, to 100 reasons', () => {
    const p = product();
    expectOk(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: reasons(100, true) }), ctx));
    const refused = expectErr(p.configureSatisfactionSurvey(validInput({ lowRatingReasons: reasons(101, true) }), ctx), InvalidSatisfactionSurveySettingsError);
    expect([refused.field, refused.reason]).toEqual(['lowRatingReasons', 'TOO_MANY_REASONS']);
  });

  describe('the exclusion list (ADR-0086 §11)', () => {
    it('forgets a deleted topic (ADR-0115 §2): it leaves the list, the rest stays, and the change is recorded', () => {
      const p = product();
      expectOk(p.configureSatisfactionSurvey(validInput({ excludedCompanyIds: [COMPANY], excludedTopicIds: [TOPIC, ...ids(2)] }), ctx));
      p.pullEvents();
      p.forgetSurveyExcludedTopic(TOPIC, ctx);
      expect(p.satisfactionSurvey).toMatchObject({ excludedCompanyIds: [COMPANY], excludedTopicIds: ids(2) });
      expect(p.pullEvents().map((e) => [e.type, e.payload])).toEqual([['products.satisfaction-survey-configured', { productId: p.id }]]);
    });

    it('records nothing when the topic is not excluded, nor for a product that never configured the survey', () => {
      const p = product();
      p.forgetSurveyExcludedTopic(TOPIC, ctx);
      expect(p.peekEvents()).toEqual([]);
      expectOk(p.configureSatisfactionSurvey(validInput({ excludedTopicIds: ids(1) }), ctx));
      p.pullEvents();
      p.forgetSurveyExcludedTopic(TOPIC, ctx);
      expect(p.peekEvents()).toEqual([]);
    });

    it('excludes no company and no topic by default', () => {
      expect(product().satisfactionSurvey).toMatchObject({ excludedCompanyIds: [], excludedTopicIds: [] });
    });

    it('keeps the listed companies and topics as canonical ids, without duplicates', () => {
      const p = product();
      expectOk(p.configureSatisfactionSurvey(validInput({ excludedCompanyIds: [COMPANY.toUpperCase(), COMPANY], excludedTopicIds: [TOPIC, TOPIC] }), ctx));
      expect(p.satisfactionSurvey).toMatchObject({ excludedCompanyIds: [COMPANY], excludedTopicIds: [TOPIC] });
    });

    it('takes up to 100 ids in each list', () => {
      const p = product();
      expectOk(p.configureSatisfactionSurvey(validInput({ excludedCompanyIds: ids(100), excludedTopicIds: ids(100) }), ctx));
      expect(p.satisfactionSurvey.excludedCompanyIds).toHaveLength(100);
    });

    it('keeps the current lists when the input leaves them out, recording nothing new', () => {
      const p = product();
      expectOk(p.configureSatisfactionSurvey(validInput({ excludedCompanyIds: [COMPANY], excludedTopicIds: [TOPIC] }), ctx));
      p.acknowledgeEvents(p.peekEvents());
      expectOk(p.configureSatisfactionSurvey(validInput(), ctx));
      expect(p.satisfactionSurvey).toMatchObject({ excludedCompanyIds: [COMPANY], excludedTopicIds: [TOPIC] });
      expect(p.peekEvents()).toEqual([]);
    });

    it('empties a list the input sends empty', () => {
      const p = product();
      expectOk(p.configureSatisfactionSurvey(validInput({ excludedCompanyIds: [COMPANY], excludedTopicIds: [TOPIC] }), ctx));
      expectOk(p.configureSatisfactionSurvey(validInput({ excludedCompanyIds: [], excludedTopicIds: [] }), ctx));
      expect(p.satisfactionSurvey).toMatchObject({ excludedCompanyIds: [], excludedTopicIds: [] });
    });
  });
});
