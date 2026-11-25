import { describe, expect, it } from 'vitest';
import { configureSatisfactionSurveyRequestSchema, satisfactionSurveySettingsSchema } from '../satisfaction-survey-settings.js';

const REASON = '00000000-0000-7000-8000-0000000000c5';

describe('satisfaction survey product settings (ADR-0086)', () => {
  const base = {
    enabled: false,
    delayHours: 24,
    frequencyCapDays: 7,
    scale: 'THUMBS' as const,
    lowRatingReasons: [] as { id: string; text: string }[],
    lowRatingBellEnabled: true,
    reportMinimumRole: 'PRODUCT_ADMIN' as const,
    excludedCompanyIds: [] as string[],
    excludedTopicIds: [] as string[],
    template: null,
  };

  it('parses GET and PUT shapes', () => {
    expect(satisfactionSurveySettingsSchema.parse({ ...base, defaultTemplate: 'Hi {{survey.link}}' })).toEqual({ ...base, defaultTemplate: 'Hi {{survey.link}}' });
    expect(configureSatisfactionSurveyRequestSchema.parse({ ...base, enabled: true, template: '  {{survey.link}}  ' }).template).toBe('{{survey.link}}');
    expect(configureSatisfactionSurveyRequestSchema.parse({ ...base, lowRatingReasons: [{ id: REASON, text: '  Slow  ' }] }).lowRatingReasons[0]?.text).toBe('Slow');
  });

  it('rejects extra keys on PUT', () => {
    expect(configureSatisfactionSurveyRequestSchema.safeParse({ ...base, defaultTemplate: 'x' }).success).toBe(false);
  });

  it('names the minimum product role that sees the CSAT report (ADR-0089 §3): always on GET, optional on PUT', () => {
    const withoutRole: Partial<typeof base> = { ...base };
    delete withoutRole.reportMinimumRole;
    expect(satisfactionSurveySettingsSchema.safeParse({ ...withoutRole, defaultTemplate: 'x' }).success).toBe(false);
    expect(configureSatisfactionSurveyRequestSchema.parse(withoutRole)).not.toHaveProperty('reportMinimumRole');
    for (const role of ['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] as const) { // ADR-0121 §5: the Lector sees it when a product picks it
      expect(configureSatisfactionSurveyRequestSchema.parse({ ...base, reportMinimumRole: role }).reportMinimumRole).toBe(role);
    }
    expect(configureSatisfactionSurveyRequestSchema.safeParse({ ...base, reportMinimumRole: 'TENANT_ADMIN' }).success).toBe(false);
  });

  it('marks each low-rating reason as archived or not (ADR-0089 §2): always on GET, optional on PUT', () => {
    const reason = { id: REASON, text: 'Slow' };
    expect(satisfactionSurveySettingsSchema.safeParse({ ...base, lowRatingReasons: [reason], defaultTemplate: 'x' }).success).toBe(false);
    expect(satisfactionSurveySettingsSchema.parse({ ...base, lowRatingReasons: [{ ...reason, archived: true }], defaultTemplate: 'x' }).lowRatingReasons).toEqual([{ ...reason, archived: true }]);
    expect(configureSatisfactionSurveyRequestSchema.parse({ ...base, lowRatingReasons: [reason] }).lowRatingReasons).toEqual([reason]);
    expect(configureSatisfactionSurveyRequestSchema.parse({ ...base, lowRatingReasons: [{ ...reason, archived: false }] }).lowRatingReasons).toEqual([{ ...reason, archived: false }]);
    expect(configureSatisfactionSurveyRequestSchema.safeParse({ ...base, lowRatingReasons: [{ ...reason, deleted: true }] }).success).toBe(false);
  });

  it('takes up to 100 reasons in all, archived included; the domain keeps 20 active (ADR-0089 §2)', () => {
    const reasons = (count: number) => Array.from({ length: count }, (_, i) => ({ id: `00000000-0000-7000-8000-${(0xd000 + i).toString(16).padStart(12, '0')}`, text: `R${i}`, archived: true }));
    expect(configureSatisfactionSurveyRequestSchema.safeParse({ ...base, lowRatingReasons: reasons(100) }).success).toBe(true);
    expect(configureSatisfactionSurveyRequestSchema.safeParse({ ...base, lowRatingReasons: reasons(101) }).success).toBe(false);
  });

  it('lists the companies and topics that never receive the survey (ADR-0086 §11): always on GET, optional on PUT, up to 100 ids each', () => {
    const ids = (count: number) => Array.from({ length: count }, (_, i) => `00000000-0000-7000-8000-${(0xe000 + i).toString(16).padStart(12, '0')}`);
    for (const field of ['excludedCompanyIds', 'excludedTopicIds'] as const) {
      const without: Partial<typeof base> = { ...base };
      delete without[field];
      expect(satisfactionSurveySettingsSchema.safeParse({ ...without, defaultTemplate: 'x' }).success).toBe(false);
      expect(configureSatisfactionSurveyRequestSchema.parse(without)).not.toHaveProperty(field);
      expect(configureSatisfactionSurveyRequestSchema.parse({ ...base, [field]: ids(100) })[field]).toHaveLength(100);
      expect(configureSatisfactionSurveyRequestSchema.safeParse({ ...base, [field]: ids(101) }).success).toBe(false);
      expect(configureSatisfactionSurveyRequestSchema.safeParse({ ...base, [field]: ['not-an-id'] }).success).toBe(false);
    }
  });
});
