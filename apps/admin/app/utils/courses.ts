import type { ArticleLanguage, Course, CourseImage, CourseListItem } from '@tasuke/sdk';
import { uploadArticleImage } from './articles';
import type { ArticleOutcome, FormOutcome, FormRefusal, KnowledgeApi } from './articles';
import { sectionTitleIn } from './course-sections';
import type { CourseSectionForm } from './course-sections';
import { characterCount } from './product-config';
import { isBlank, MAX_WAY_DESCRIPTION, MAX_WAY_TITLE, sameIds, sameWords, translationStateOf, wayActions, waysShown, wordErrors, wayWordsIn, withWayWords } from './ways';
import type { WayActions, WayChange, Words } from './ways';

/** The courses of Dojo (ADR-0170 §5): what a form holds and checks, what the list shows, and the calls through the BFF. The API judges the rest. */

// The limits of the API, written again: the panel only imports the SDK. A title and a description are as long as those of an article.
export const MAX_COURSE_TITLE = MAX_WAY_TITLE;
export const MAX_COURSE_DESCRIPTION = MAX_WAY_DESCRIPTION;
/** ADR-0178 §2. */
export const MAX_COURSE_AUDIENCE = 120;
export const MAX_COURSE_ARTICLES = 50;
export const MAX_COURSE_SECTIONS = 20;
/** ADR-0182 §2: those of an article, without the ones that move. */
export const COURSE_IMAGE_TYPES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp'];

export interface CourseForm {
  title: string;
  description: string;
  /** Who it is for (ADR-0178 §2): a line, or nothing. */
  audience: string;
  /** In the order somebody learns best. */
  articleIds: string[];
  /** None, or `articleIds` split among them (ADR-0177 §2). */
  sections: CourseSectionForm[];
  /** Whether finishing it gives a certificate (ADR-0170 §7). */
  certificate: boolean;
  /** ADR-0182 §2: a drawing of the gallery or an image that was uploaded; `null` for its automatic drawing. */
  image: CourseImage | null;
  /** That of its words, and what they say in the other one (ADR-0172 §5). */
  language: ArticleLanguage;
  translations: Array<CourseWords & { language: ArticleLanguage }>;
}
export interface CourseWords extends Words {
  audience: string;
}
export type CourseFormField = Exclude<keyof CourseForm, 'certificate' | 'language'>;
const COURSE_FORM_FIELDS: readonly CourseFormField[] = ['title', 'description', 'audience', 'articleIds', 'translations', 'sections', 'image'];

export const emptyCourseForm = (): CourseForm => ({ title: '', description: '', audience: '', articleIds: [], sections: [], certificate: false, image: null, language: 'es', translations: [] });
export const courseForm = ({ title, description, audience, articleIds, sections, certificate, image, language, translations }: Pick<Course, keyof CourseForm>): CourseForm => ({
  title,
  description,
  audience,
  articleIds: [...articleIds],
  sections: sections.map((section) => ({ title: section.title, translations: section.translations.map((translation) => ({ language: translation.language, title: translation.title })), articleIds: [...section.articleIds] })),
  certificate,
  image,
  language,
  translations: translations.map((translation) => ({ language: translation.language, title: translation.title, description: translation.description, audience: translation.audience })),
});

const audienceIn = (form: CourseForm, language: ArticleLanguage): string => (language === form.language ? form.audience : (form.translations.find((translation) => translation.language === language)?.audience ?? ''));
export const courseWordsIn = (form: CourseForm, language: ArticleLanguage): CourseWords => ({ ...wayWordsIn(form, language), audience: audienceIn(form, language) });
export const withCourseWords = (form: CourseForm, language: ArticleLanguage, words: Partial<CourseWords>): CourseForm => withWayWords(form, language, { ...courseWordsIn(form, language), ...words });
/** A course opens in Spanish. When all that was written of it is in the other language, that one is its own. */
export function inItsLanguage(form: CourseForm): CourseForm {
  const written = form.translations.find(({ title }) => title.trim() !== '');
  if (written === undefined || !isBlank(form) || form.audience.trim() !== '' || form.sections.some(({ title }) => title.trim() !== '')) return form;
  const sections = form.sections.map((section) => ({
    ...section,
    title: sectionTitleIn(section, form.language, written.language),
    translations: section.translations.filter((translation) => translation.language !== written.language),
  }));
  return { ...form, ...written, sections, translations: form.translations.filter((translation) => translation !== written) };
}
/** Whether the customers are told of it in another language: only once its title and its description are both there. Whole, once who it is for (ADR-0178 §2) and the titles of its sections (ADR-0177 §2) are too, when the original says them. */
export function courseTranslationState(form: CourseForm, language: ArticleLanguage): 'missing' | 'partial' | 'whole' {
  const titles = form.sections.filter((section) => section.title.trim() !== '').map((section) => sectionTitleIn(section, form.language, language).trim());
  return translationStateOf(form, language, form.audience.trim() === '' ? titles : [audienceIn(form, language).trim(), ...titles]);
}
/** One that says nothing in a language is as one nobody wrote there. */
const sameAudience = (a: CourseForm, b: CourseForm): boolean =>
  a.audience === b.audience &&
  [...a.translations, ...b.translations].every(({ language }) => {
    const [one, other] = [audienceIn(a, language), audienceIn(b, language)];
    return one === other || (one.trim() === '' && other.trim() === '');
  });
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
/** What a chosen image is, in words. */
export const courseImageText = (image: CourseImage, t: (key: string, values?: Record<string, unknown>) => string): string =>
  image.kind === 'UPLOADED' ? t('dojo.course.image.uploaded') : t(image.variant === 'SECOND' ? 'dojo.course.image.drawingSecond' : 'dojo.course.image.drawing', { name: t(`dojo.course.image.drawings.${image.drawing}`) });
const sameImage = (a: CourseImage | null, b: CourseImage | null): boolean => {
  if (a?.kind === 'DRAWING') return b?.kind === 'DRAWING' && a.drawing === b.drawing && (a.variant ?? 'FIRST') === (b.variant ?? 'FIRST');
  return a?.kind === 'UPLOADED' ? b?.kind === 'UPLOADED' && a.imageId === b.imageId : b === null;
};
export const sameCourseForm = (a: CourseForm, b: CourseForm): boolean =>
  sameWords(a, b) && sameAudience(a, b) && a.certificate === b.certificate && sameImage(a.image, b.image) && sameIds(a.articleIds, b.articleIds) && sameSections(a, b);

/** A reason of the API (`REQUIRED`, `TOO_LONG`), found here first so that the agent need not wait for it. */
export type CourseFormErrors = Partial<Record<CourseFormField, 'REQUIRED' | 'TOO_LONG'>>;
/**
 * A draft needs a title. One the customers see, or are about to (`live`), needs a description and an article too. Whether they can read any of its articles is left to the API: the list on
 * screen may be older than what somebody just published.
 */
export function courseFormErrors(form: CourseForm, live: boolean): CourseFormErrors {
  const errors: CourseFormErrors = wordErrors(form, live);
  const long = (said: string): boolean => characterCount(said.trim()) > MAX_COURSE_TITLE;
  const longAudience = (said: string): boolean => characterCount(said.trim()) > MAX_COURSE_AUDIENCE;
  if (longAudience(form.audience)) errors.audience = 'TOO_LONG';
  if (form.sections.some((section) => section.translations.some((said) => long(said.title))) || form.translations.some((said) => longAudience(said.audience))) errors.translations = 'TOO_LONG';
  if (form.sections.some((section) => section.title.trim() === '')) errors.sections = 'REQUIRED';
  else if (form.sections.some((section) => long(section.title))) errors.sections = 'TOO_LONG';
  if (form.articleIds.length > MAX_COURSE_ARTICLES) errors.articleIds = 'TOO_LONG';
  else if (live && form.articleIds.length === 0) errors.articleIds = 'REQUIRED';
  return errors;
}

/** The courses of the list, in the order of the API: the archived ones apart, unless a search is looking for a title. */
export const coursesShown = (courses: readonly CourseListItem[], query: string): { readonly current: CourseListItem[]; readonly archived: CourseListItem[] } => waysShown(courses, query);

export type CourseRefusal = FormRefusal<CourseFormField>;
export type CourseOutcome<T extends object = { readonly version: number }> = FormOutcome<T, CourseFormField>;
export type CourseChange = WayChange;

export interface CourseActions extends WayActions<CourseForm, Course, CourseFormField> {
  /** An image for the courses of the product, kept with those of its articles. */
  uploadImage(productId: string, file: File): Promise<ArticleOutcome<{ readonly id: string }>>;
}
/** The courses through the BFF. */
export const courseActions = (api: KnowledgeApi): CourseActions => ({
  ...wayActions<CourseForm, Course, CourseFormField>(api, '/api/knowledge/courses', COURSE_FORM_FIELDS),
  uploadImage: (productId, file) => uploadArticleImage(api, productId, file, COURSE_IMAGE_TYPES),
});
