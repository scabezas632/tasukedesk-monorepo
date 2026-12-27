import type { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKeyOn } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Ok, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import type { MonitoredServiceReader, MonitoredServiceRow } from '../../application/ports/monitored-service.reader.js';
import { MonitoredService, serviceKey } from '../../domain/monitored-service.js';
import type { MonitoredServiceRepository } from '../../domain/monitored-service.repository.js';
import type { MonitoredServiceDoc } from './monitored-service.schema.js';

const AGGREGATE_TYPE = 'MonitoredService';

const toAggregate = (doc: MonitoredServiceDoc): MonitoredService =>
  MonitoredService.fromSnapshot({ id: fromBinary(doc._id), version: doc.version, name: doc.name, componentIds: doc.componentIds.map(fromBinary), createdAt: doc.createdAt });

const rowOf = ({ _id, name, componentIds, lastAlert }: MonitoredServiceDoc): MonitoredServiceRow => ({
  id: fromBinary(_id),
  name,
  componentIds: componentIds.map(fromBinary),
  lastAlert: lastAlert === undefined ? null : { at: lastAlert.at, connectionId: fromBinary(lastAlert.connectionId) },
});

/** The services of the monitoring (ADR-0173 §7): the aggregate, what is read of it to show it, and the last alert that named each one. */
export class MongoMonitoredServiceStore implements MonitoredServiceRepository, MonitoredServiceReader {
  constructor(
    private readonly services: TenantScopedCollection<MonitoredServiceDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<MonitoredService>> {
    const doc = await this.services.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findByNames(names: readonly string[]): Promise<readonly MonitoredService[]> {
    return names.length === 0 ? [] : (await this.services.find({ key: { $in: names.map(serviceKey) } })).map(toAggregate);
  }

  count(): Promise<number> {
    return this.services.countDocuments({});
  }

  async save(service: MonitoredService): Promise<Result<void, ConcurrencyError>> {
    if (service.isRemoved) return this.remove(service);
    const { id, name, componentIds, createdAt } = service.toSnapshot();
    // `lastAlert` is left out: only an alert writes it.
    const document = { _id: toBinary(id), name, key: serviceKey(name), componentIds: componentIds.map(toBinary), createdAt };
    try {
      return await this.writer.saveAggregate(this.services, service, { aggregateType: AGGREGATE_TYPE, document });
    } catch (error) {
      if (isDuplicateKeyOn(error, 'tenantId', 'key')) return Err(new ConcurrencyError(AGGREGATE_TYPE, id)); // somebody saved its name first
      throw error;
    }
  }

  async keepArrived(service: MonitoredService): Promise<void> {
    const { id, name, componentIds, createdAt } = service.toSnapshot();
    await this.services.updateOne({ key: serviceKey(name) }, { $setOnInsert: { _id: toBinary(id), version: 1, name, componentIds: componentIds.map(toBinary), createdAt } }, { upsert: true });
  }

  async recordAlert(names: readonly string[], { at, connectionId }: { readonly at: Date; readonly connectionId: string }): Promise<void> {
    await this.services.updateMany({ key: { $in: names.map(serviceKey) }, 'lastAlert.at': { $not: { $gte: at } } }, { $set: { lastAlert: { at, connectionId: toBinary(connectionId) } } });
  }

  async list(): Promise<readonly MonitoredServiceRow[]> {
    return (await this.services.find({}, { projection: { name: 1, componentIds: 1, lastAlert: 1 }, sort: { key: 1 } })).map(rowOf);
  }

  /** The document goes, conditional on the version it was read with, with its event in the same transaction. */
  private async remove(service: MonitoredService): Promise<Result<void, ConcurrencyError>> {
    const events = service.peekEvents();
    const outcome = await this.writer.atomically(async (): Promise<Result<void, ConcurrencyError>> => {
      const { deletedCount } = await this.services.deleteOne({ _id: toBinary(service.id), version: service.version });
      if (deletedCount === 0) return Err(new ConcurrencyError(AGGREGATE_TYPE, service.id));
      await this.writer.record(events);
      return Ok(undefined);
    });
    if (outcome.isOk()) service.acknowledgeEvents(events);
    return outcome;
  }
}
