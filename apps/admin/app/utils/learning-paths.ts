import type { LearningPath } from '@tasuke/sdk';
import type { FormRefusal, KnowledgeApi } from './articles';
import { isBlank, sameIds, sameWords, wayActions, wordErrors } from './ways';
import type { WayActions, WayForm } from './ways';

/** The paths of courses of Dojo (ADR-0177 §3): what a form holds and checks, and the calls through the BFF. The API judges the rest. */

export const MAX_PATH_COURSES = 20;

export interface LearningPathForm extends WayForm {
  /** In the order somebody learns best. */
  courseIds: string[];
}
export type LearningPathFormField = 'title' | 'description' | 'courseIds' | 'translations';
const FIELDS: readonly LearningPathFormField[] = ['title', 'description', 'courseIds', 'translations'];

export const emptyLearningPathForm = (): LearningPathForm => ({ title: '', description: '', courseIds: [], certificate: false, language: 'es', translations: [] });
export const learningPathForm = ({ title, description, courseIds, certificate, language, translations }: Pick<LearningPath, keyof LearningPathForm>): LearningPathForm => ({
  title,
  description,
  courseIds: [...courseIds],
  certificate,
  language,
  translations: translations.map((translation) => ({ language: translation.language, title: translation.title, description: translation.description })),
});
export const sameLearningPathForm = (a: LearningPathForm, b: LearningPathForm): boolean => sameWords(a, b) && a.certificate === b.certificate && sameIds(a.courseIds, b.courseIds);

/** A path opens in Spanish. When all that was written of it is in the other language, that one is its own. */
export function pathInItsLanguage(form: LearningPathForm): LearningPathForm {
  const written = form.translations.find(({ title }) => title.trim() !== '');
  if (written === undefined || !isBlank(form)) return form;
  return { ...form, ...written, translations: form.translations.filter((translation) => translation !== written) };
}

export type LearningPathFormErrors = Partial<Record<LearningPathFormField, 'REQUIRED' | 'TOO_LONG'>>;
/** A draft needs a title. One the customers see, or are about to (`live`), a description and a course too; whether they see any of its courses is left to the API. */
export function learningPathFormErrors(form: LearningPathForm, live: boolean): LearningPathFormErrors {
  const errors: LearningPathFormErrors = wordErrors(form, live);
  if (form.courseIds.length > MAX_PATH_COURSES) errors.courseIds = 'TOO_LONG';
  else if (live && form.courseIds.length === 0) errors.courseIds = 'REQUIRED';
  return errors;
}

export type LearningPathRefusal = FormRefusal<LearningPathFormField>;
export type LearningPathActions = WayActions<LearningPathForm, LearningPath, LearningPathFormField>;
export const learningPathActions = (api: KnowledgeApi): LearningPathActions => wayActions(api, '/api/knowledge/learning-paths', FIELDS);
