import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { Binary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { MonitoringSignals } from '../../application/ports/monitoring-signals.js';
import type { MonitoringSignal, SignalOutcome } from '../../domain/monitoring-signal.js';
import type { MonitoringConnectionDoc } from './monitoring-connection.schema.js';
import type { MonitoringSignalDoc } from './monitoring-signal.schema.js';

const IGNORED = { ignored: { $exists: true } } as const;

const toSignal = ({ _id, connectionId, receivedAt, content, kind, ignored, outcome }: MonitoringSignalDoc): MonitoringSignal => ({
  id: fromBinary(_id),
  connectionId: fromBinary(connectionId),
  receivedAt,
  content: content === null ? null : { alert: { hash: content.alert.hash, shown: content.alert.shown }, word: content.word, services: content.services },
  kind,
  ignored: ignored ?? null,
  outcome: outcome === undefined ? null : { did: outcome.did, bulletinId: outcome.bulletinId === null ? null : fromBinary(outcome.bulletinId), left: outcome.left },
});

/** The signals of the monitoring (ADR-0173 §6), which forget themselves, and the last moment each connection heard from its tool, which does not. */
export class MongoMonitoringSignalStore implements MonitoringSignals {
  constructor(
    private readonly signals: TenantScopedCollection<MonitoringSignalDoc>,
    private readonly connections: TenantScopedCollection<MonitoringConnectionDoc>,
  ) {}

  async record({ id, connectionId, receivedAt, content, kind, ignored }: MonitoringSignal): Promise<void> {
    const connection = toBinary(connectionId);
    await this.signals.create([
      { _id: toBinary(id), connectionId: connection, receivedAt, content: content === null ? null : { ...content, services: [...content.services] }, kind, ...(ignored === null ? {} : { ignored }) },
    ]);
    await this.connections.updateOne({ _id: connection }, { $max: { lastSignalAt: receivedAt } }); // two at once may be written out of their order
  }

  async find(id: string): Promise<Option<MonitoringSignal>> {
    const doc = await this.signals.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toSignal(doc));
  }

  async conclude(id: string, { did, bulletinId, left }: SignalOutcome): Promise<void> {
    await this.signals.updateOne({ _id: toBinary(id) }, { $set: { outcome: { did, bulletinId: bulletinId === null ? null : toBinary(bulletinId), left } } });
  }

  async page({ connectionId, ignoredOnly, limit, after }: { readonly connectionId: string; readonly ignoredOnly: boolean; readonly limit: number; readonly after?: string }): Promise<readonly MonitoringSignal[]> {
    const filter = { connectionId: toBinary(connectionId), ...(ignoredOnly ? IGNORED : {}), ...(after === undefined ? {} : { _id: { $lt: toBinary(after) } }) };
    return (await this.signals.driver.find(filter, { sort: { _id: -1 }, limit })).map(toSignal);
  }

  async ignoredSince(since: Date, connectionIds: readonly string[]): Promise<ReadonlyMap<string, number>> {
    const filter = { ...IGNORED, connectionId: { $in: connectionIds.map(toBinary) }, receivedAt: { $gte: since } };
    const counted = await this.signals.driver.aggregate<{ _id: Binary; ignored: number }>(filter, [{ $group: { _id: '$connectionId', ignored: { $sum: 1 } } }]);
    return new Map(counted.map(({ _id, ignored }) => [fromBinary(_id), ignored]));
  }
}
