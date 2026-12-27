import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { AlertedIncident, AlertedIncidents } from '../../application/ports/alerted-incidents.js';
import type { BulletinLabel, BulletinReader, PastBulletins } from '../../application/ports/bulletin.reader.js';
import { Bulletin } from '../../domain/bulletin.js';
import type { BulletinSnapshot } from '../../domain/bulletin.js';
import type { BulletinRepository } from '../../domain/bulletin.repository.js';
import type { IncidentAlerts, OpenIncident } from '../../domain/incident-alerts.js';
import type { BulletinDoc, BulletinState } from './bulletin.schema.js';

const idOf = (id: Binary | null | undefined): string | null => (id === null || id === undefined ? null : fromBinary(id));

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
  createdBy: idOf(doc.createdBy),
  untouched: doc.untouched ?? false,
  createdAt: doc.createdAt,
  publishedAt: doc.publishedAt,
  closedAt: doc.closedAt,
  affectedTotal: doc.affectedTotal ?? null,
  discarded: doc.discarded === undefined || doc.discarded === null ? null : { at: doc.discarded.at, by: idOf(doc.discarded.by), into: idOf(doc.discarded.into) },
});

const stateOf = ({ publishedAt, closedAt, discarded }: BulletinSnapshot): BulletinState => {
  if (discarded !== null) return discarded.into === null ? 'DISCARDED' : 'JOINED';
  if (publishedAt === null) return 'DRAFT';
  return closedAt === null ? 'OPEN' : 'CLOSED';
};

const alertsOf = ({ connectionIds, services, total, active, firstFiredAt, lastRecoveredAt, ignored = [] }: NonNullable<BulletinDoc['alerts']>): IncidentAlerts => ({
  connectionIds: connectionIds.map(fromBinary),
  services: services.map(({ name, since }) => ({ name, since })),
  total,
  active,
  firstFiredAt,
  lastRecoveredAt,
  ignored: ignored.map(fromBinary),
});

const alertsDocOf = ({ connectionIds, services, ignored, ...known }: IncidentAlerts): NonNullable<BulletinDoc['alerts']> => ({
  ...{ connectionIds: connectionIds.map(toBinary), services: services.map((service) => ({ ...service })), ignored: ignored.map(toBinary) },
  ...known,
});

const componentsOf = ({ components }: Pick<BulletinSnapshot, 'components'>): BulletinDoc['components'] => components.map((c) => ({ componentId: toBinary(c.componentId), impact: c.impact }));

const documentOf = (s: BulletinSnapshot): Omit<BulletinDoc, 'version' | 'tenantId' | 'alerts'> => ({
  _id: toBinary(s.id),
  state: stateOf(s),
  kind: s.kind,
  title: s.title,
  components: componentsOf(s),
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
  discarded: s.discarded === null ? null : { at: s.discarded.at, by: s.discarded.by === null ? null : toBinary(s.discarded.by), into: s.discarded.into === null ? null : toBinary(s.discarded.into) },
});

const FIELDS: Record<Exclude<keyof BulletinDoc, '_id' | 'tenantId' | 'updates' | 'alerts'>, 1> = {
  version: 1, state: 1, kind: 1, title: 1, components: 1, audience: 1, startedAt: 1, schedule: 1, draft: 1, createdBy: 1, createdAt: 1, publishedAt: 1, closedAt: 1, affectedTotal: 1,
  discarded: 1, untouched: 1,
};
/** What a list reads: the whole bulletin, with the last of its updates. */
const LISTED = { ...FIELDS, updates: { $slice: -1 } };

/** The bulletins of the organization in context (ADR-0173 §2): the repository of the aggregate, what the lists read, and what the monitoring reads and writes beside it (§6). */
export class MongoBulletinStore implements BulletinRepository, BulletinReader, AlertedIncidents {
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

  countDrafts(by: 'PEOPLE' | 'MONITORING'): Promise<number> {
    return this.bulletins.countDocuments({ state: 'DRAFT', createdBy: by === 'MONITORING' ? null : { $ne: null } });
  }

  /** Through the model, as `findAlerted`: the driver would read outside the unit of work of the signal. */
  async openIncidents(): Promise<readonly OpenIncident[]> {
    const docs = await this.bulletins.find({ state: { $in: ['DRAFT', 'OPEN'] }, kind: 'INCIDENT' }, { projection: { 'components.componentId': 1, 'alerts.services.name': 1, 'alerts.ignored': 1 }, sort: { _id: -1 } });
    return docs.map(({ _id, components, alerts }) => ({
      ...{ id: fromBinary(_id), componentIds: components.map((c) => fromBinary(c.componentId)) },
      ...{ services: (alerts?.services ?? []).map(({ name }) => name), ignored: (alerts?.ignored ?? []).map(fromBinary) },
    }));
  }

  async findAlerted(bulletinId: string): Promise<Option<AlertedIncident>> {
    const doc = await this.bulletins.findOne({ _id: toBinary(bulletinId) });
    return doc === null ? None : Some({ bulletin: Bulletin.fromSnapshot(snapshotOf(doc)), alerts: doc.alerts === undefined ? null : alertsOf(doc.alerts) });
  }

  async keepAlerts(bulletinId: string, alerts: IncidentAlerts | null): Promise<void> {
    await this.bulletins.updateOne({ _id: toBinary(bulletinId) }, alerts === null ? { $unset: { alerts: 1 } } : { $set: { alerts: alertsDocOf(alerts) } });
  }

  async alertsOf(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, IncidentAlerts>> {
    const docs = bulletinIds.length === 0 ? [] : await this.bulletins.find({ _id: { $in: bulletinIds.map(toBinary) }, alerts: { $exists: true } }, { projection: { alerts: 1 } });
    return new Map(docs.map(({ _id, alerts }) => [fromBinary(_id), alertsOf(alerts as NonNullable<typeof alerts>)]));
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

  async labelsOf(bulletinIds: readonly string[]): Promise<ReadonlyMap<string, BulletinLabel>> {
    const docs = bulletinIds.length === 0 ? [] : await this.bulletins.find({ _id: { $in: bulletinIds.map(toBinary) } }, { projection: { title: 1, 'components.componentId': 1 } });
    return new Map(docs.map(({ _id, title, components }) => [fromBinary(_id), { title, components: components.length }]));
  }

  private async newest(filter: Record<string, unknown>, options: { readonly projection?: typeof LISTED; readonly limit?: number } = {}): Promise<readonly BulletinSnapshot[]> {
    return (await this.bulletins.driver.find(filter, { sort: { _id: -1 }, ...options })).map(snapshotOf);
  }
}
