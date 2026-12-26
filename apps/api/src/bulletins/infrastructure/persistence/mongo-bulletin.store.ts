import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { MAX_BULLETINS_READ } from '../../application/ports/bulletin.reader.js';
import type { BulletinReader } from '../../application/ports/bulletin.reader.js';
import { Bulletin } from '../../domain/bulletin.js';
import type { BulletinSnapshot } from '../../domain/bulletin.js';
import type { BulletinRepository } from '../../domain/bulletin.repository.js';
import type { BulletinDoc, BulletinState } from './bulletin.schema.js';

const snapshotOf = (doc: BulletinDoc): BulletinSnapshot => ({
  id: fromBinary(doc._id),
  version: doc.version,
  kind: doc.kind,
  title: doc.title,
  components: doc.components.map((c) => ({ componentId: fromBinary(c.componentId), impact: c.impact })),
  startedAt: doc.startedAt,
  draft: doc.draft === null ? null : { stage: doc.draft.stage, text: doc.draft.text },
  updates: doc.updates.map((u) => ({ id: fromBinary(u.id), stage: u.stage, text: u.text, at: u.at, authorId: fromBinary(u.authorId), editedAt: u.editedAt })),
  createdBy: fromBinary(doc.createdBy),
  createdAt: doc.createdAt,
  publishedAt: doc.publishedAt,
  closedAt: doc.closedAt,
});

const stateOf = ({ publishedAt, closedAt }: BulletinSnapshot): BulletinState => (publishedAt === null ? 'DRAFT' : closedAt === null ? 'OPEN' : 'CLOSED');

const documentOf = (s: BulletinSnapshot): Omit<BulletinDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  state: stateOf(s),
  kind: s.kind,
  title: s.title,
  components: s.components.map((c) => ({ componentId: toBinary(c.componentId), impact: c.impact })),
  startedAt: s.startedAt,
  draft: s.draft === null ? null : { ...s.draft },
  updates: s.updates.map((u) => ({ ...u, id: toBinary(u.id), authorId: toBinary(u.authorId) })),
  createdBy: toBinary(s.createdBy),
  createdAt: s.createdAt,
  publishedAt: s.publishedAt,
  closedAt: s.closedAt,
});

/** The bulletins of the organization in context (ADR-0173 §2): the repository of the aggregate and what the lists read. */
export class MongoBulletinStore implements BulletinRepository, BulletinReader {
  constructor(
    private readonly bulletins: TenantScopedCollection<BulletinDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Bulletin>> {
    const doc = await this.bulletins.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(Bulletin.fromSnapshot(snapshotOf(doc)));
  }

  async save(bulletin: Bulletin): Promise<Result<void, ConcurrencyError>> {
    return await this.writer.saveAggregate(this.bulletins, bulletin, { aggregateType: 'Bulletin', document: documentOf(bulletin.toSnapshot()) });
  }

  async discard(bulletin: Bulletin): Promise<Result<void, ConcurrencyError>> {
    // Only while it is the draft that was read: one published meanwhile stays.
    const { deletedCount } = await this.bulletins.deleteOne({ _id: toBinary(bulletin.id), version: bulletin.version, state: 'DRAFT' });
    return deletedCount === 0 ? Err(new ConcurrencyError('Bulletin', bulletin.id)) : Ok(undefined);
  }

  async names(componentId: string): Promise<boolean> {
    return (await this.bulletins.driver.findOne({ 'components.componentId': toBinary(componentId) }, { projection: { _id: 1 } })) !== null;
  }

  open(): Promise<readonly BulletinSnapshot[]> {
    return this.newest({ state: 'OPEN' }, MAX_BULLETINS_READ);
  }

  drafts(): Promise<readonly BulletinSnapshot[]> {
    return this.newest({ state: 'DRAFT' }, MAX_BULLETINS_READ);
  }

  closedSince(since: Date): Promise<readonly BulletinSnapshot[]> {
    return this.newest({ closedAt: { $gte: since } }, MAX_BULLETINS_READ);
  }

  closedPage({ limit, after }: { readonly limit: number; readonly after?: string }): Promise<readonly BulletinSnapshot[]> {
    return this.newest({ state: 'CLOSED', ...(after === undefined ? {} : { _id: { $lt: toBinary(after) } }) }, limit);
  }

  countClosed(): Promise<number> {
    return this.bulletins.countDocuments({ state: 'CLOSED' });
  }

  private async newest(filter: Record<string, unknown>, limit: number): Promise<readonly BulletinSnapshot[]> {
    return (await this.bulletins.driver.find(filter, { sort: { _id: -1 }, limit })).map(snapshotOf);
  }
}
