import type { DisclosedLearning, PersonDataSource } from '../../../privacy/application/ports/person-data.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ArticleReadingDoc } from './article-reading.schema.js';
import type { ArticleDoc } from './article.schema.js';
import type { CertificateDoc } from './certificate.schema.js';
import type { CourseDoc } from './course.schema.js';
import type { ExamAttemptDoc } from './exam-attempt.schema.js';
import type { LearningPathDoc } from './learning-path.schema.js';
import type { LearningProgressDoc } from './learning-progress.schema.js';

export interface KnowledgePersonDataDeps {
  readonly readings: TenantScopedCollection<ArticleReadingDoc>;
  readonly attempts: TenantScopedCollection<ExamAttemptDoc>;
  readonly progress: TenantScopedCollection<LearningProgressDoc>;
  readonly certificates: TenantScopedCollection<CertificateDoc>;
  readonly articles: TenantScopedCollection<ArticleDoc>;
  readonly courses: TenantScopedCollection<CourseDoc>;
  readonly paths: TenantScopedCollection<LearningPathDoc>;
}

type Titles = ReadonlyMap<string, string>;

const oldestFirst = <T>(rows: readonly T[], at: (row: T) => Date): T[] => [...rows].sort((a, b) => at(a).getTime() - at(b).getTime());

/**
 * ADR-0191 §3: what the academy keeps of them. An article is named by what was published, never by its draft; an exam has no title and takes that of the article or the course it is
 * of, whose id it has. A certificate goes as it was issued, without who annulled it nor why: that is text of the team.
 */
export class KnowledgePersonDataSource implements PersonDataSource<'knowledge'> {
  readonly context = 'knowledge';

  constructor(private readonly deps: KnowledgePersonDataDeps) {}

  async read(contactIds: readonly string[]): Promise<DisclosedLearning> {
    const theirs = { contactId: { $in: contactIds.map(toBinary) } };
    const [readings, attempts, progress, certificates] = await Promise.all([
      this.deps.readings.driver.find(theirs, { projection: { articleId: 1, readAt: 1, resolved: 1 }, sort: { readAt: 1 } }),
      this.deps.attempts.driver.find(theirs, { projection: { examId: 1, answeredAt: 1, right: 1, total: 1, passed: 1 }, sort: { answeredAt: 1 } }),
      this.deps.progress.driver.find(theirs, { projection: { articles: 1, courses: 1, learningPaths: 1, exams: 1 } }),
      this.deps.certificates.driver.find(theirs, { projection: { title: 1, academyName: 1, 'pii.name': 1, earnedOn: 1, 'annulment.at': 1 }, sort: { earnedAt: 1 } }),
    ]);
    const finished = progress.flatMap((doc) => [
      ...(doc.articles ?? []).map(({ articleId, completedAt }) => ({ kind: 'ARTICLE' as const, id: articleId, at: completedAt })),
      ...(doc.courses ?? []).map(({ courseId, completedAt }) => ({ kind: 'COURSE' as const, id: courseId, at: completedAt })),
      ...(doc.learningPaths ?? []).map(({ learningPathId, completedAt }) => ({ kind: 'PATH' as const, id: learningPathId, at: completedAt })),
      ...(doc.exams ?? []).map(({ examId, passedAt }) => ({ kind: 'EXAM' as const, id: examId, at: passedAt })), // kept after the attempt is gone
    ]);
    const examined = [...attempts.map(({ examId }) => examId), ...finished.filter(({ kind }) => kind === 'EXAM').map(({ id }) => id)];
    const titles = await this.titlesOf(
      [...readings.map(({ articleId }) => articleId), ...examined, ...finished.filter(({ kind }) => kind === 'ARTICLE').map(({ id }) => id)],
      [...examined, ...finished.filter(({ kind }) => kind === 'COURSE').map(({ id }) => id)],
      finished.filter(({ kind }) => kind === 'PATH').map(({ id }) => id),
    );
    const titleOf = (id: Binary): string | null => titles.get(fromBinary(id)) ?? null;
    return {
      readings: readings.map(({ articleId, readAt, resolved }) => ({ title: titleOf(articleId), readAt, helped: resolved ?? null })),
      exams: attempts.map(({ examId, answeredAt, right, total, passed }) => ({ title: titleOf(examId), answeredAt, right, total, passed })),
      progress: oldestFirst(finished, ({ at }) => at).map(({ kind, id, at }) => ({ kind, title: titleOf(id), at })),
      certificates: certificates.map(({ title, academyName, pii, earnedOn, annulment }) => ({ title, academyName, name: pii.name, earnedOn, annulled: Boolean(annulment) })),
    };
  }

  /** One query for each kind, however many rows name the same thing. What does not exist any more is not in it. */
  private async titlesOf(articleIds: readonly Binary[], courseIds: readonly Binary[], pathIds: readonly Binary[]): Promise<Titles> {
    const asked = (ids: readonly Binary[]) => ({ _id: { $in: [...new Map(ids.map((id) => [fromBinary(id), id])).values()] } });
    const [articles, courses, paths] = await Promise.all([
      articleIds.length === 0 ? [] : this.deps.articles.driver.find(asked(articleIds), { projection: { 'published.content.title': 1 } }),
      courseIds.length === 0 ? [] : this.deps.courses.driver.find(asked(courseIds), { projection: { title: 1 } }),
      pathIds.length === 0 ? [] : this.deps.paths.driver.find(asked(pathIds), { projection: { title: 1 } }),
    ]);
    const named = [...articles.map(({ _id, published }) => ({ _id, title: published?.content.title })), ...courses, ...paths];
    return new Map(named.flatMap(({ _id, title }) => (title ? [[fromBinary(_id), title] as const] : [])));
  }
}
