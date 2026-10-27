import type { SatisfactionSurveySettings } from '@tasuke/sdk';
import { fillTemplate, templateTooLong, unknownTemplateFields } from './template-fields';

export const SATISFACTION_SURVEY_FIELDS = ['ticket.number', 'product.name', 'contact.firstName', 'survey.link'] as const;
export type SatisfactionSurveyField = (typeof SATISFACTION_SURVEY_FIELDS)[number];

export const MAX_SATISFACTION_SURVEY_CHARACTERS = 2000;

export const previewSatisfactionSurvey = (template: string, values: Readonly<Record<SatisfactionSurveyField, string>>): string => fillTemplate(template, values);

export const unknownSatisfactionSurveyFields = (template: string): string[] => unknownTemplateFields(template, SATISFACTION_SURVEY_FIELDS);

export const satisfactionSurveyTooLong = (text: string): boolean => templateTooLong(text, MAX_SATISFACTION_SURVEY_CHARACTERS);

export const satisfactionSurveyMissingLink = (template: string): boolean => template.trim() !== '' && !template.includes('{{survey.link}}');

export type { SatisfactionSurveySettings };
