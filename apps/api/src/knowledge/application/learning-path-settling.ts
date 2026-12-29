import type { ArticleRepository } from '../domain/article.repository.js';
import type { CourseRepository } from '../domain/course.repository.js';
import type { LearningPathRepository } from '../domain/learning-path.repository.js';
import type { LearningPathToFinish } from './ports/learning-progress.store.js';

export interface PathEndingDeps {
  readonly articles: Pick<ArticleRepository, 'listPublished'>;
  readonly courses: Pick<CourseRepository, 'listPublished'>;
  readonly learningPaths: Pick<LearningPathRepository, 'listPublished'>;
}

/**
 * ADR-0177 §3: what it takes to finish, as they are now, the paths of a product that have one of these courses, or the one named: every course of theirs that the customers see. It is asked once
 * the courses are settled, since a path is finished by whoever has them kept as finished.
 */
export async function pathEndingsOf(
  { articles, courses, learningPaths }: PathEndingDeps,
  productId: string,
  courseIds: ReadonlySet<string>,
  learningPathId?: string,
): Promise<ReadonlyArray<Omit<LearningPathToFinish, 'contactId'>>> {
  const paths = (await learningPaths.listPublished([productId])).filter((path) => path.id === learningPathId || path.courseIds.some((id) => courseIds.has(id)));
  if (paths.length === 0) return [];
  const [published, read] = await Promise.all([courses.listPublished([productId]), articles.listPublished(productId)]);
  const readable = new Set(read.map(({ id }) => id));
  const seen = new Set(published.filter((course) => course.articleIds.some((id) => readable.has(id))).map(({ id }) => id));
  return paths.map((path) => ({ productId, learningPathId: path.id, courseIds: path.courseIds.filter((id) => seen.has(id)) }));
}
