import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { ARTICLE_LANGUAGES } from '../../domain/article.js';
import type { CourseRepository, PublishedCourse } from '../../domain/course.repository.js';
import { Course, CourseStatus } from '../../domain/course.js';
import type { CourseContent, CourseSnapshot } from '../../domain/course.js';
import type { CourseImage } from '../../domain/course-image.js';
import type { CourseDoc } from './course.schema.js';

const agentToDoc = (agentId: string | null): Binary | null => (agentId === null ? null : toBinary(agentId));
const agentOf = (value: Binary | null): string | null => (value === null ? null : fromBinary(value));
const imageOf = (image: CourseDoc['image']): CourseImage | null => {
  if (image === undefined || image === null) return null;
  return image.kind === 'DRAWING' ? { kind: image.kind, drawing: image.drawing, variant: image.variant ?? 'FIRST' } : { kind: image.kind, imageId: fromBinary(image.imageId) };
};
const imageToDoc = (image: CourseImage | null): NonNullable<CourseDoc['image']> | null => (image?.kind === 'UPLOADED' ? { kind: image.kind, imageId: toBinary(image.imageId) } : image);
const contentOf = ({ title, description, audience = '', articleIds, certificate, language = ARTICLE_LANGUAGES[0], translations = [], sections = [], image }: Pick<CourseDoc, keyof CourseContent>): CourseContent => ({
  title,
  description,
  audience,
  articleIds: articleIds.map(fromBinary),
  certificate,
  language,
  translations: translations.map((translation) => ({ language: translation.language, title: translation.title, description: translation.description, audience: translation.audience ?? '' })),
  sections: sections.map((section) => ({ title: section.title, translations: section.translations.map(({ language: of, title: said }) => ({ language: of, title: said })), articleIds: section.articleIds.map(fromBinary) })),
  image: imageOf(image),
});

const snapshotOf = (doc: CourseDoc): CourseSnapshot => ({
  id: fromBinary(doc._id),
  version: doc.version,
  productId: fromBinary(doc.productId),
  status: doc.status,
  content: contentOf(doc),
  createdAt: doc.createdAt,
  createdBy: agentOf(doc.createdBy),
  updatedAt: doc.updatedAt,
  updatedBy: agentOf(doc.updatedBy),
});

const toDocument = ({ content, ...s }: CourseSnapshot): Omit<CourseDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  productId: toBinary(s.productId),
  status: s.status,
  title: content.title,
  description: content.description,
  audience: content.audience,
  articleIds: content.articleIds.map(toBinary),
  certificate: content.certificate,
  language: content.language,
  translations: content.translations.map((translation) => ({ ...translation })),
  sections: content.sections.map((section) => ({ title: section.title, translations: section.translations.map((translation) => ({ ...translation })), articleIds: section.articleIds.map(toBinary) })),
  image: imageToDoc(content.image),
  createdAt: s.createdAt,
  createdBy: agentToDoc(s.createdBy),
  updatedAt: s.updatedAt,
  updatedBy: agentToDoc(s.updatedBy),
});

/** `courses` (ADR-0170 §5) behind the tenant chokepoint, written with its events through the AggregateWriter (ADR-0021), conditional on the version. */
export class MongoCourseRepository implements CourseRepository {
  constructor(
    private readonly courses: TenantScopedCollection<CourseDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Course>> {
    const canonical = canonicalUuid(id);
    if (canonical === undefined) return None; // BSON UUIDs would throw on it
    const doc = await this.courses.findOne({ _id: toBinary(canonical) });
    return doc === null ? None : Some(Course.fromSnapshot(snapshotOf(doc)));
  }

  save(course: Course): Promise<Result<void, ConcurrencyError>> {
    return this.writer.saveAggregate(this.courses, course, { aggregateType: 'Course', document: toDocument(course.toSnapshot()) });
  }

  async countByProduct(productId: string): Promise<number> {
    const product = canonicalUuid(productId);
    return product === undefined ? 0 : this.courses.countDocuments({ productId: toBinary(product) });
  }

  async listByProduct(productId: string): Promise<readonly CourseSnapshot[]> {
    const product = canonicalUuid(productId);
    return product === undefined ? [] : (await this.courses.find({ productId: toBinary(product) }, { sort: { updatedAt: -1, _id: -1 } })).map(snapshotOf);
  }

  async listPublished(productIds: readonly string[]): Promise<readonly PublishedCourse[]> {
    const docs = await this.courses.find({ productId: { $in: productIds.map(toBinary) }, status: CourseStatus.PUBLISHED });
    return docs.map((doc) => ({ id: fromBinary(doc._id), productId: fromBinary(doc.productId), ...contentOf(doc) }));
  }
}
