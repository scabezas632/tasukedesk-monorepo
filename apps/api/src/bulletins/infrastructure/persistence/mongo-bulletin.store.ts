import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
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
  audience: doc.audience === undefined || doc.audience.kind === 'ALL' ? { kind: 'ALL' } : { kind: 'SOME', companyIds: doc.audience.companyIds.map(fromBinary) },
  startedAt: doc.startedAt,
  schedule: doc.schedule === undefined || doc.schedule === null ? null : { startsAt: doc.schedule.startsAt, endsAt: doc.schedule.endsAt, visibleFrom: doc.schedule.visibleFrom },
  draft: doc.draft === null ? null : { stage: doc.draft.stage, text: doc.draft.text },
  updates: doc.updates.map((u) => ({ id: fromBinary(u.id), stage: u.stage, text: u.text, at: u.at, authorId: fromBinary(u.authorId), editedAt: u.editedAt })),
  createdBy: fromBinary(doc.createdBy),
  createdAt: doc.createdAt,
  publishedAt: doc.publishedAt,
  closedAt: doc.closedAt,
  affectedTotal: doc.affectedTotal ?? null,
});

const stateOf = ({ publishedAt, closedAt }: BulletinSnapshot): BulletinState => (publishedAt === null ? 'DRAFT' : closedAt === null ? 'OPEN' : 'CLOSED');

const documentOf = (s: BulletinSnapshot): Omit<BulletinDoc, 'version' | 'tenantId'> => ({
  _id: toBinary(s.id),
  state: stateOf(s),
  kind: s.kind,
  title: s.title,
  components: s.components.map((c) => ({ componentId: toBinary(c.componentId), impact: c.impact })),
  audience: s.audience.kind === 'ALL' ? { kind: 'ALL' } : { kind: 'SOME', companyIds: s.audience.companyIds.map(toBinary) },
  startedAt: s.startedAt,
  schedule: s.schedule === null ? null : { ...s.schedule },
  draft: s.draft === null ? null : { ...s.draft },
  updates: s.updates.map((u) => ({ ...u, id: toBinary(u.id), authorId: toBinary(u.authorId) })),
  createdBy: toBinary(s.createdBy),
  createdAt: s.createdAt,
  publishedAt: s.publishedAt,
  closedAt: s.closedAt,
  affectedTotal: s.affectedTotal,
});

const FIELDS: Record<Exclude<keyof BulletinDoc, '_id' | 'tenantId' | 'updates'>, 1> = {
  version: 1, state: 1, kind: 1, title: 1, components: 1, audience: 1, startedAt: 1, schedule: 1, draft: 1, createdBy: 1, createdAt: 1, publishedAt: 1, closedAt: 1, affectedTotal: 1,
};
/** What a list reads: the whole bulletin, with the last of its updates. */
const LISTED = { ...FIELDS, updates: { $slice: -1 } };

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

  countDrafts(): Promise<number> {
    return this.bulletins.countDocuments({ state: 'DRAFT' });
  }

  open(): Promise<readonly BulletinSnapshot[]> {
    return this.newest({ state: 'OPEN' }, { projection: LISTED });
  }

  openInFull(): Promise<readonly BulletinSnapshot[]> {
    return this.newest({ state: 'OPEN' });
  }

  drafts(): Promise<readonly BulletinSnapshot[]> {
    return this.newest({ state: 'DRAFT' }, { projection: LISTED });
  }

  closedSince(since: Date): Promise<readonly BulletinSnapshot[]> {
    return this.newest({ closedAt: { $gte: since } });
  }

  closedPage({ limit, after }: { readonly limit: number; readonly after?: string }): Promise<readonly BulletinSnapshot[]> {
    return this.newest({ state: 'CLOSED', ...(after === undefined ? {} : { _id: { $lt: toBinary(after) } }) }, { projection: LISTED, limit });
  }

  countClosed(): Promise<number> {
    return this.bulletins.countDocuments({ state: 'CLOSED' });
  }

  private async newest(filter: Record<string, unknown>, options: { readonly projection?: typeof LISTED; readonly limit?: number } = {}): Promise<readonly BulletinSnapshot[]> {
    return (await this.bulletins.driver.find(filter, { sort: { _id: -1 }, ...options })).map(snapshotOf);
  }
}
