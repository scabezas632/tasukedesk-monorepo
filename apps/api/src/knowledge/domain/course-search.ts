import { articleTermsOf, lastWordOf } from './article-terms.js';
import { markedIn } from './article-excerpt.js';
import type { ExcerptPiece } from './article-excerpt.js';
import { lookIn } from './article-search.js';
import type { ArticleLanguage } from './article.js';
import type { PublishedCourse } from './course.repository.js';
import { courseToldIn, languagesOfCourse } from './reading-language.js';

/** How many a customer is offered. Few: a course is a longer way than an article, and what is looked for is a question. */
export const MAX_FOUND_COURSES = 3;

/** A course that was found, with what was looked for told apart in what it says, in the language it is offered in. */
export interface FoundCourse {
  readonly courseId: string;
  readonly title: readonly ExcerptPiece[];
  readonly description: readonly ExcerptPiece[];
}

/**
 * ADR-0187: the courses that say what is looked for of themselves, the ones that say the most of it first, as the articles are found: in the title, in the description, and in their sections or
 * in who they are for. In any language, each course once. Pure: what a customer searches goes no further.
 */
export function searchCourses(courses: readonly PublishedCourse[], text: string, language?: ArticleLanguage): readonly FoundCourse[] {
  if (lastWordOf(text) === undefined) return [];
  const shelf = courses.map((course) => ({
    course: courseToldIn(course, language),
    texts: languagesOfCourse(course).map((of) => {
      const { title, description, audience, sections } = courseToldIn(course, of);
      return { language: of, title, terms: articleTermsOf({ title, summary: description, text: [audience, ...sections.map((section) => section.title)].join('\n') }) };
    }),
  }));
  return [...lookIn(shelf, text)]
    .sort((a, b) => b.score - a.score || a.item.course.title.length - b.item.course.title.length || (a.item.course.id < b.item.course.id ? -1 : 1))
    .map(({ item: { course, texts }, wordsIn }) => {
      const words = wordsIn(texts.findIndex((one) => one.language === course.language));
      return { courseId: course.id, title: markedIn(course.title, words), description: markedIn(course.description, words) };
    });
}
