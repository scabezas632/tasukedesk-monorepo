import type { ArticleLanguage, Course, CourseListItem } from '@tasuke/sdk';
import { attemptChange, MAX_ARTICLE_SUMMARY, MAX_ARTICLE_TITLE } from './articles';
import type { FormOutcome, FormRefusal, KnowledgeApi } from './articles';
import { sectionTitleIn } from './course-sections';
import type { CourseSectionForm } from './course-sections';
import { characterCount } from './product-config';
import { nameMatches } from './topic-tree';

/** The courses of Dojo (ADR-0170 §5): what a form holds and checks, what the list shows, and the calls through the BFF. The API judges the rest. */

// The limits of the API, written again: the panel only imports the SDK. A title and a description are as long as those of an article.
export const MAX_COURSE_TITLE = MAX_ARTICLE_TITLE;
export const MAX_COURSE_DESCRIPTION = MAX_ARTICLE_SUMMARY;
export const MAX_COURSE_ARTICLES = 50;
export const MAX_COURSE_SECTIONS = 20;

export interface CourseForm {
  title: string;
  description: string;
  /** In the order somebody learns best. */
  articleIds: string[];
  /** None, or `articleIds` split among them (ADR-0177 §2). */
  sections: CourseSectionForm[];
  /** Whether finishing it gives a certificate (ADR-0170 §7). */
  certificate: boolean;
  /** That of the title and the description, and what they say in the other one (ADR-0172 §5). */
  language: ArticleLanguage;
  translations: Array<CourseWords & { language: ArticleLanguage }>;
}
export interface CourseWords {
  title: string;
  description: string;
}
export type CourseFormField = Exclude<keyof CourseForm, 'certificate' | 'language'>;
const COURSE_FORM_FIELDS: readonly CourseFormField[] = ['title', 'description', 'articleIds', 'translations', 'sections'];

export const emptyCourseForm = (): CourseForm => ({ title: '', description: '', articleIds: [], sections: [], certificate: false, language: 'es', translations: [] });
export const courseForm = ({ title, description, articleIds, sections, certificate, language, translations }: Pick<Course, keyof CourseForm>): CourseForm => ({
  title,
  description,
  articleIds: [...articleIds],
  sections: sections.map((section) => ({ title: section.title, translations: section.translations.map((translation) => ({ language: translation.language, title: translation.title })), articleIds: [...section.articleIds] })),
  certificate,
  language,
  translations: translations.map((translation) => ({ language: translation.language, title: translation.title, description: translation.description })),
});

/** What a course says in a language: empty where nobody wrote it. */
export function courseWordsIn(form: CourseForm, language: ArticleLanguage): CourseWords {
  const { title, description } = language === form.language ? form : (form.translations.find((translation) => translation.language === language) ?? { title: '', description: '' });
  return { title, description };
}
export const withCourseWords = (form: CourseForm, language: ArticleLanguage, words: Partial<CourseWords>): CourseForm =>
  language === form.language ? { ...form, ...words } : { ...form, translations: [...form.translations.filter((translation) => translation.language !== language), { language, ...courseWordsIn(form, language), ...words }] };
const isBlank = ({ title, description }: CourseWords): boolean => title.trim() === '' && description.trim() === '';
/** A course opens in Spanish. When all that was written of it is in the other language, that one is its own. */
export function inItsLanguage(form: CourseForm): CourseForm {
  const written = form.translations.find(({ title }) => title.trim() !== '');
  if (written === undefined || !isBlank(form) || form.sections.some(({ title }) => title.trim() !== '')) return form;
  const sections = form.sections.map((section) => ({
    ...section,
    title: sectionTitleIn(section, form.language, written.language),
    translations: section.translations.filter((translation) => translation.language !== written.language),
  }));
  return { ...form, ...written, sections, translations: form.translations.filter((translation) => translation !== written) };
}
/** Whether the customers are told of it in another language: only once its title and its description are both there. Whole, once the titles of its sections are too (ADR-0177 §2). */
export function courseTranslationState(form: CourseForm, language: ArticleLanguage): 'missing' | 'partial' | 'whole' {
  const { title, description } = courseWordsIn(form, language);
  const titles = form.sections.filter((section) => section.title.trim() !== '').map((section) => sectionTitleIn(section, form.language, language).trim());
  if (isBlank({ title, description }) && titles.every((one) => one === '')) return 'missing';
  return title.trim() === '' || description.trim() === '' || titles.includes('') ? 'partial' : 'whole';
}
const sameTranslations = (a: CourseForm, b: CourseForm): boolean =>
  [...a.translations, ...b.translations].every(({ language }) => {
    const [one, other] = [courseWordsIn(a, language), courseWordsIn(b, language)];
    return (isBlank(one) && isBlank(other)) || (one.title === other.title && one.description === other.description);
  });
const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, at) => id === b[at]);
const sameSections = (a: CourseForm, b: CourseForm): boolean =>
  a.sections.length === b.sections.length &&
  a.sections.every((section, at) => {
    const other = b.sections[at];
    if (other === undefined || section.title !== other.title || !sameIds(section.articleIds, other.articleIds)) return false;
    // One that says nothing is as none.
    return [...section.translations, ...other.translations].every(({ language }) => {
      const [one, two] = [sectionTitleIn(section, a.language, language), sectionTitleIn(other, b.language, language)];
      return one === two || (one.trim() === '' && two.trim() === '');
    });
  });
export const sameCourseForm = (a: CourseForm, b: CourseForm): boolean =>
  a.language === b.language && sameTranslations(a, b) && a.title === b.title && a.description === b.description && a.certificate === b.certificate && sameIds(a.articleIds, b.articleIds) && sameSections(a, b);

/** A reason of the API (`REQUIRED`, `TOO_LONG`), found here first so that the agent need not wait for it. */
export type CourseFormErrors = Partial<Record<CourseFormField, 'REQUIRED' | 'TOO_LONG'>>;
/**
 * A draft needs a title. One the customers see, or are about to (`live`), needs a description and an article too. Whether they can read any of its articles is left to the API: the list on
 * screen may be older than what somebody just published.
 */
export function courseFormErrors(form: CourseForm, live: boolean): CourseFormErrors {
  const [title, description] = [characterCount(form.title.trim()), characterCount(form.description.trim())];
  const errors: CourseFormErrors = {};
  if (title === 0) errors.title = 'REQUIRED';
  else if (title > MAX_COURSE_TITLE) errors.title = 'TOO_LONG';
  if (description > MAX_COURSE_DESCRIPTION) errors.description = 'TOO_LONG';
  else if (live && description === 0) errors.description = 'REQUIRED';
  const long = (said: string): boolean => characterCount(said.trim()) > MAX_COURSE_TITLE;
  if (
    form.translations.some((said) => long(said.title) || characterCount(said.description.trim()) > MAX_COURSE_DESCRIPTION) ||
    form.sections.some((section) => section.translations.some((said) => long(said.title)))
  )
    errors.translations = 'TOO_LONG';
  if (form.sections.some((section) => section.title.trim() === '')) errors.sections = 'REQUIRED';
  else if (form.sections.some((section) => long(section.title))) errors.sections = 'TOO_LONG';
  if (form.articleIds.length > MAX_COURSE_ARTICLES) errors.articleIds = 'TOO_LONG';
  else if (live && form.articleIds.length === 0) errors.articleIds = 'REQUIRED';
  return errors;
}

/** The courses of the list, in the order of the API: the archived ones apart, unless a search is looking for a title, which looks in all of them. */
export function coursesShown(courses: readonly CourseListItem[], query: string): { readonly current: CourseListItem[]; readonly archived: CourseListItem[] } {
  if (query.trim() !== '') return { current: courses.filter(({ title }) => nameMatches(title, query)), archived: [] };
  return { current: courses.filter(({ status }) => status !== 'ARCHIVED'), archived: courses.filter(({ status }) => status === 'ARCHIVED') };
}

export const MAX_LISTED_STEPS = 6;
/** The articles a course of the list shows as steps, `ending` being the steps after them (its exam, its certificate): past six, one step says how many articles more there are. */
export function listedSteps(articleIds: readonly string[], ending: number): { readonly shown: readonly string[]; readonly more: number } {
  if (articleIds.length + ending <= MAX_LISTED_STEPS) return { shown: articleIds, more: 0 };
  const shown = articleIds.slice(0, MAX_LISTED_STEPS - ending - 1);
  return { shown, more: articleIds.length - shown.length };
}

export type CourseRefusal = FormRefusal<CourseFormField>;
export type CourseOutcome<T extends object = { readonly version: number }> = FormOutcome<T, CourseFormField>;
export type CourseChange = 'publish' | 'archive' | 'restore';

/** The courses through the BFF; a refusal of a change is an answer, never a rejection. A read rejects, as every read of the panel does. */
export function courseActions(api: KnowledgeApi) {
  const COURSES = '/api/knowledge/courses';
  const urlOf = (id: string): string => `${COURSES}/${encodeURIComponent(id)}`;
  const attempt = <T extends object = { readonly version: number }>(call: Promise<unknown>): Promise<CourseOutcome<T>> => attemptChange(call, COURSE_FORM_FIELDS);
  return {
    read: async (id: string): Promise<Course> => (await api(urlOf(id))) as Course,
    create: (productId: string, form: CourseForm) => attempt<{ readonly id: string; readonly version: number }>(api(COURSES, { method: 'POST', body: { productId, ...form } })),
    save: (id: string, expectedVersion: number, form: CourseForm) => attempt(api(urlOf(id), { method: 'PUT', body: { ...form, expectedVersion } })),
    change: (id: string, change: CourseChange, expectedVersion: number) => attempt(api(`${urlOf(id)}/${change}`, { method: 'POST', body: { expectedVersion } })),
  };
}
export type CourseActions = ReturnType<typeof courseActions>;
