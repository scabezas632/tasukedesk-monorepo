import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { BulletinReader, PastBulletins } from '../../application/ports/bulletin.reader.js';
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
  createdBy: doc.createdBy === null ? null : fromBinary(doc.createdBy),
  untouched: doc.untouched ?? false,
  createdAt: doc.createdAt,
  publishedAt: doc.publishedAt,
  closedAt: doc.closedAt,
  affectedTotal: doc.affectedTotal ?? null,
  discarded: doc.discarded === undefined || doc.discarded === null ? null : { at: doc.discarded.at, by: doc.discarded.by === null ? null : fromBinary(doc.discarded.by) },
});

const stateOf = ({ publishedAt, closedAt, discarded }: BulletinSnapshot): BulletinState => {
  if (publishedAt === null) return discarded === null ? 'DRAFT' : 'DISCARDED';
  return closedAt === null ? 'OPEN' : 'CLOSED';
};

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
  createdBy: s.createdBy === null ? null : toBinary(s.createdBy),
  untouched: s.untouched,
  createdAt: s.createdAt,
  publishedAt: s.publishedAt,
  closedAt: s.closedAt,
  affectedTotal: s.affectedTotal,
  discarded: s.discarded === null ? null : { at: s.discarded.at, by: s.discarded.by === null ? null : toBinary(s.discarded.by) },
});

const FIELDS: Record<Exclude<keyof BulletinDoc, '_id' | 'tenantId' | 'updates'>, 1> = {
  version: 1, state: 1, kind: 1, title: 1, components: 1, audience: 1, startedAt: 1, schedule: 1, draft: 1, createdBy: 1, createdAt: 1, publishedAt: 1, closedAt: 1, affectedTotal: 1,
  discarded: 1, untouched: 1,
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

  pastPage(which: PastBulletins, { limit, after }: { readonly limit: number; readonly after?: string }): Promise<readonly BulletinSnapshot[]> {
    return this.newest({ state: which, ...(after === undefined ? {} : { _id: { $lt: toBinary(after) } }) }, { projection: LISTED, limit });
  }

  countPast(which: PastBulletins): Promise<number> {
    return this.bulletins.countDocuments({ state: which });
  }

  private async newest(filter: Record<string, unknown>, options: { readonly projection?: typeof LISTED; readonly limit?: number } = {}): Promise<readonly BulletinSnapshot[]> {
    return (await this.bulletins.driver.find(filter, { sort: { _id: -1 }, ...options })).map(snapshotOf);
  }
}
