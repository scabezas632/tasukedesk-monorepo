import { describe, expect, it } from 'vitest';
import { configureSatisfactionSurveyRequestSchema, satisfactionSurveySettingsSchema } from '../satisfaction-survey-settings.js';

const ID = '00000000-0000-7000-8000-000000000001';
const REASON = '00000000-0000-7000-8000-0000000000c5';

describe('satisfaction survey product settings (ADR-0086)', () => {
  const base = {
    enabled: false,
    delayHours: 24,
    frequencyCapDays: 7,
    scale: 'THUMBS' as const,
    lowRatingReasons: [] as { id: string; text: string }[],
    lowRatingBellEnabled: true,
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
});
