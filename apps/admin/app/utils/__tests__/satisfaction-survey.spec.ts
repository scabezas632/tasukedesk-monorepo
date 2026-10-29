import { describe, expect, it } from 'vitest';
import {
  satisfactionExclusionChoices,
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

describe('the choices of the exclusion list (ADR-0086 §11)', () => {
  const topic = (id: string, name: string, parentTopicId: string | null = null, archived = false) => ({ id, name, parentTopicId, archived, depth: parentTopicId === null ? 0 : 1 });
  const directory = {
    companies: [
      { id: 'c2', name: 'Beta' },
      { id: 'c1', name: 'acme' },
    ],
    topics: [topic('t1', 'Aplicación'), topic('t2', 'Login', 't1'), topic('t3', 'Antiguo', null, true), topic('t4', 'Retirado', null, true)],
  };
  const labels = { archivedTopic: (name: string) => `${name} (archivado)`, unknownCompany: 'Empresa ya no disponible' };
  const none = { companyIds: [], topicIds: [] };

  it('offers every company by name and the active topics by their path', () => {
    const choices = satisfactionExclusionChoices(directory as never, none, labels);
    expect(choices.companies).toEqual([
      { value: 'c1', label: 'acme' },
      { value: 'c2', label: 'Beta' },
    ]);
    expect(choices.topics).toEqual([
      { value: 't1', label: 'Aplicación' },
      { value: 't2', label: 'Aplicación › Login' },
    ]);
  });

  it('keeps offering an archived topic the list already names, marked as archived', () => {
    expect(satisfactionExclusionChoices(directory as never, { ...none, topicIds: ['t3'] }, labels).topics.at(-1)).toEqual({ value: 't3', label: 'Antiguo (archivado)' });
  });

  it('keeps offering a company the list names that is no longer in the registry, so it can be removed', () => {
    expect(satisfactionExclusionChoices(directory as never, { ...none, companyIds: ['c1', 'gone'] }, labels).companies).toEqual([
      { value: 'c1', label: 'acme' },
      { value: 'c2', label: 'Beta' },
      { value: 'gone', label: 'Empresa ya no disponible' },
    ]);
  });
});
