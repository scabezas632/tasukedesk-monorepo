import { describe, expect, it } from 'vitest';
import {
  MAX_SATISFACTION_SURVEY_DELAY_HOURS,
  MAX_SATISFACTION_SURVEY_FREQUENCY_CAP_DAYS,
  MIN_SATISFACTION_SURVEY_DELAY_HOURS,
  satisfactionSurveyDelayHoursValid,
  satisfactionSurveyFrequencyCapDaysValid,
} from '../satisfaction-survey';

describe('satisfaction survey settings bounds (ADR-0086 §1)', () => {
  it('accepts delay hours and frequency cap only as whole numbers in range', () => {
    expect(satisfactionSurveyDelayHoursValid(MIN_SATISFACTION_SURVEY_DELAY_HOURS)).toBe(true);
    expect(satisfactionSurveyDelayHoursValid(MAX_SATISFACTION_SURVEY_DELAY_HOURS)).toBe(true);
    expect(satisfactionSurveyDelayHoursValid(0)).toBe(false);
    expect(satisfactionSurveyDelayHoursValid(1.5)).toBe(false);
    expect(satisfactionSurveyFrequencyCapDaysValid(0)).toBe(true);
    expect(satisfactionSurveyFrequencyCapDaysValid(MAX_SATISFACTION_SURVEY_FREQUENCY_CAP_DAYS)).toBe(true);
    expect(satisfactionSurveyFrequencyCapDaysValid(-1)).toBe(false);
    expect(satisfactionSurveyFrequencyCapDaysValid(Number.NaN)).toBe(false);
  });
});
