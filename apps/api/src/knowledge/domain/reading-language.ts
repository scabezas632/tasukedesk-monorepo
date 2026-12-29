import type { SuggestableArticle, SuggestableTranslation } from './article.repository.js';
import type { ArticleLanguage } from './article.js';
import type { TranslatedWords } from './catalogue-content.js';
import type { CourseContent, CourseSection } from './course.js';

/** What an article says of itself in a language, and which publication that is. */
export type PublishedHead = Pick<SuggestableTranslation, 'language' | 'number' | 'title' | 'summary'>;

/** The article in each language it is published in, the original first. */
export const publishedTextsOf = ({ language, number, title, summary, translations }: PublishedHead & Pick<SuggestableArticle, 'translations'>): readonly PublishedHead[] => [
  { language, number, title, summary },
  ...translations,
];

/**
 * ADR-0172 §2: the article as whoever reads in this language is told of it: in it while it is published so, else in the original, whose `language` is the mark they see. It is the last thing
 * done to an article, which no longer says from then on which language was the original.
 */
export function readIn(article: SuggestableArticle, language: ArticleLanguage | undefined): SuggestableArticle {
  const translation = article.translations.find((one) => one.language === language);
  return translation === undefined ? article : { ...article, language: translation.language, title: translation.title, summary: translation.summary };
}

/** Which publication of the article is the one it is told in, before `readIn` and after it. */
export const numberReadIn = ({ language, number, translations }: Pick<SuggestableArticle, 'language' | 'number' | 'translations'>): number =>
  translations.find((one) => one.language === language)?.number ?? number;

/** Those of a course or of a path. */
type CourseWords = TranslatedWords & { readonly translations: readonly TranslatedWords[] };
const isSaid = ({ title, description }: TranslatedWords): boolean => title !== '' && description !== '';

/** The languages the customers are told of a course in, the original first. */
export const languagesOfCourse = ({ language, translations }: CourseWords): readonly ArticleLanguage[] => [language, ...translations.filter(isSaid).map((translation) => translation.language)];

/** The same of a course, whose title and description are there in that language or not at all (ADR-0172 §5). Who it is for is said in that same language, or not said (ADR-0178 §2). */
export function readCourseIn<T extends CourseWords>(course: T, language: ArticleLanguage | undefined): T {
  const translation = course.translations.find((one) => one.language === language && isSaid(one));
  return translation === undefined ? course : { ...course, ...translation };
}

/** A section as somebody is told of it: `language` is the one its title is in. */
export type ToldSection = CourseSection & { readonly language: ArticleLanguage };

/**
 * A course as whoever reads in this language is told of it: its own words, and the title of each section, which is all one says, in theirs or else in the original (ADR-0177 §2). It takes the
 * course as written: one already translated no longer says which language was the original.
 */
export function courseToldIn<T extends CourseWords & Pick<CourseContent, 'sections'>>(course: T, language: ArticleLanguage | undefined): Omit<T, 'sections'> & { readonly sections: readonly ToldSection[] } {
  const sections = course.sections.map((section): ToldSection => {
    const translation = section.translations.find((one) => one.language === language);
    return translation === undefined ? { ...section, language: course.language } : { ...section, title: translation.title, language: translation.language };
  });
  return { ...readCourseIn(course, language), sections };
}
