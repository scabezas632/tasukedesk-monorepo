import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { MonitoringConnectionNotFoundError } from '../domain/monitoring.errors.js';
import type { MonitoringNotAllowedError } from '../domain/monitoring.errors.js';
import type { MonitoringPolicy } from './monitoring.policy.js';
import type { BulletinAgentNames } from './ports/bulletin-agent-names.js';
import type { MonitoringConnectionReader, MonitoringConnectionRow } from './ports/monitoring-connection.reader.js';
import type { MonitoringSignals } from './ports/monitoring-signals.js';

const DAY_MS = 24 * 3_600_000;

export interface MonitoringReadingDeps {
  readonly reader: MonitoringConnectionReader;
  readonly signals: MonitoringSignals;
  readonly agents: BulletinAgentNames;
  readonly policy: MonitoringPolicy;
  readonly clock: Clock;
}

interface CreatedBySomebody {
  /** `displayName` is `null` when the organization does not have that agent any more. */
  readonly createdBy: { readonly agentId: string; readonly displayName: string | null };
}

export interface MonitoringConnectionListItem extends CreatedBySomebody, Pick<MonitoringConnectionRow, 'id' | 'tool' | 'name' | 'createdAt' | 'lastSignalAt' | 'revokedAt'> {
  /** How many of its signals were ignored since the moment that was asked. */
  readonly ignored: number;
}

/** `previousKeyValidUntil` is `null` once that moment passed: the previous key no longer works. */
export interface MonitoringConnectionView extends CreatedBySomebody, Omit<MonitoringConnectionRow, 'createdBy'> {}

/** ADR-0173 §6: the connections of the organization, for who publishes. */
export class ListMonitoringConnections {
  constructor(private readonly deps: MonitoringReadingDeps) {}

  /** `ignoredSince`: from when the ignored signals are counted, the reader's own midnight for «today»; left out, the last 24 hours. */
  async execute(query: { readonly actor: ActorRef; readonly ignoredSince?: Date | undefined }): Promise<Result<readonly MonitoringConnectionListItem[], MonitoringNotAllowedError>> {
    const { agents, clock, policy, reader, signals } = this.deps;
    const allowed = policy.mayRead(query.actor);
    if (allowed.isErr()) return allowed;
    const rows = await reader.list();
    if (rows.length === 0) return Ok([]);
    const [names, ignored] = await Promise.all([agents.displayNamesOf([...new Set(rows.map((row) => row.createdBy))]), signals.ignoredSince(query.ignoredSince ?? new Date(clock.now().getTime() - DAY_MS))]);
    return Ok(
      rows.map(({ id, tool, name, createdBy, createdAt, lastSignalAt, revokedAt }) => ({
        id,
        tool,
        name,
        createdAt,
        createdBy: { agentId: createdBy, displayName: names.get(createdBy) ?? null },
        lastSignalAt,
        ignored: ignored.get(id) ?? 0,
        revokedAt,
      })),
    );
  }
}

export class GetMonitoringConnection {
  constructor(private readonly deps: MonitoringReadingDeps) {}

  async execute(query: { readonly actor: ActorRef; readonly connectionId: string }): Promise<Result<MonitoringConnectionView, MonitoringNotAllowedError | MonitoringConnectionNotFoundError>> {
    const { agents, clock, policy, reader } = this.deps;
    const allowed = policy.mayRead(query.actor);
    if (allowed.isErr()) return allowed;
    const id = canonicalUuid(query.connectionId);
    const found = id === undefined ? undefined : await reader.find(id);
    if (found === undefined || found.isNone()) return Err(new MonitoringConnectionNotFoundError());
    const { createdBy, previousKeyValidUntil, ...row } = found.unwrap();
    const names = await agents.displayNamesOf([createdBy]);
    return Ok({
      ...row,
      createdBy: { agentId: createdBy, displayName: names.get(createdBy) ?? null },
      previousKeyValidUntil: previousKeyValidUntil !== null && previousKeyValidUntil > clock.now() ? previousKeyValidUntil : null,
    });
  }
}
