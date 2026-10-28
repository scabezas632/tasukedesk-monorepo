import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { SatisfactionScale } from '../../../shared/kernel/satisfaction-scale.js';
import { Product } from '../product.js';
import { InvalidSatisfactionSurveySettingsError } from '../product.errors.js';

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

  it.each(['AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] as const)('keeps %s as the minimum role that sees the report', (role) => {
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
