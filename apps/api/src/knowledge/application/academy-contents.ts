import type { ArticleRepository } from '../domain/article.repository.js';
import type { CourseRepository } from '../domain/course.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';

/** What an academy has, for who has not entered yet (ADR-0186): whether, never what it is called nor how much there is. */
export interface AcademyContents {
  readonly courses: boolean;
  /** In a lesson of a course. */
  readonly videos: boolean;
  /** At the end of a course. */
  readonly certificates: boolean;
}
export const NOTHING_INSIDE: AcademyContents = { courses: false, videos: false, certificates: false };

export interface AcademyContentsDeps {
  readonly courses: Pick<CourseRepository, 'listPublished'>;
  readonly articles: Pick<ArticleRepository, 'listPublished'>;
  readonly settings: Pick<KnowledgeSettingsRepository, 'academyNames'>;
}

/** Of what is published now in these products. A course without anything to read is shown to nobody, so it does not count (ADR-0170 §5). */
export async function contentsOf({ courses, articles, settings }: AcademyContentsDeps, productIds: readonly string[]): Promise<AcademyContents> {
  const published = await courses.listPublished(productIds);
  if (published.length === 0) return NOTHING_INSIDE;
  const [lists, names] = await Promise.all([Promise.all(productIds.map((id) => articles.listPublished(id))), settings.academyNames(productIds)]);
  const hasVideo = new Map(lists.flat().map(({ id, video }) => [id, video !== null]));
  const offered = published.filter(({ articleIds }) => articleIds.some((id) => hasVideo.has(id)));
  return {
    courses: offered.length > 0,
    videos: offered.some(({ articleIds }) => articleIds.some((id) => hasVideo.get(id))),
    certificates: offered.some(({ certificate, productId }) => certificate && names.has(productId)),
  };
}
