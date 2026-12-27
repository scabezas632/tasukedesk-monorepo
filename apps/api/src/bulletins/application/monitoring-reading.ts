import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { PageQuery } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { Clock } from '../../shared/kernel/clock.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, None, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { MonitoringSignal, SignalDeed, SignalOutcome } from '../domain/monitoring-signal.js';
import { MonitoringConnectionNotFoundError } from '../domain/monitoring.errors.js';
import type { MonitoringNotAllowedError } from '../domain/monitoring.errors.js';
import type { MonitoringPolicy } from './monitoring.policy.js';
import type { BulletinAgentNames } from './ports/bulletin-agent-names.js';
import type { BulletinReader } from './ports/bulletin.reader.js';
import type { MonitoringConnectionReader, MonitoringConnectionRow } from './ports/monitoring-connection.reader.js';
import { MONITORING_SIGNAL_DAYS } from './ports/monitoring-signals.js';
import type { MonitoringSignals } from './ports/monitoring-signals.js';

const DAY_MS = 24 * 3_600_000;

export interface MonitoringReadingDeps {
  readonly reader: MonitoringConnectionReader;
  readonly signals: MonitoringSignals;
  readonly bulletins: Pick<BulletinReader, 'titlesOf'>;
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
export interface MonitoringConnectionView extends CreatedBySomebody, Omit<MonitoringConnectionRow, 'createdBy'> {
  /** How many of the signals that are kept were ignored. */
  readonly ignored: number;
}

/** What is shown of a signal: `word` is the tool's own, `null` when the message could not be read. */
export interface MonitoringSignalView extends Pick<MonitoringSignal, 'id' | 'receivedAt' | 'kind' | 'ignored'> {
  readonly word: string | null;
  readonly services: readonly string[];
  /** What it did; `null` until its work is done, and always of an ignored one. */
  readonly outcome: SignalOutcomeView | null;
}

export interface SignalOutcomeView {
  readonly did: SignalDeed;
  /** The incident of its alert as it is called now: without a title while nobody gave it one. `null` when there was none. */
  readonly bulletin: { readonly id: string; readonly title: string } | null;
  /** Of one that recovered: how many alerts of that incident were still active. */
  readonly left: number | null;
}

/** `connectionId` as the caller typed it: what is not an id is a connection that does not exist. */
async function findConnection(reader: MonitoringConnectionReader, connectionId: string): Promise<Result<MonitoringConnectionRow, MonitoringConnectionNotFoundError>> {
  const id = canonicalUuid(connectionId);
  const found = id === undefined ? None : await reader.find(id);
  return found.isNone() ? Err(new MonitoringConnectionNotFoundError()) : Ok(found.unwrap());
}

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
    const since = query.ignoredSince ?? new Date(clock.now().getTime() - DAY_MS);
    const [names, ignored] = await Promise.all([agents.displayNamesOf([...new Set(rows.map((row) => row.createdBy))]), signals.ignoredSince(since, rows.map((row) => row.id))]);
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
    const { agents, clock, policy, reader, signals } = this.deps;
    const allowed = policy.mayRead(query.actor);
    if (allowed.isErr()) return allowed;
    const found = await findConnection(reader, query.connectionId);
    if (found.isErr()) return found;
    const { createdBy, previousKeyValidUntil, ...row } = found.unwrap();
    const now = clock.now();
    const [names, ignored] = await Promise.all([agents.displayNamesOf([createdBy]), signals.ignoredSince(new Date(now.getTime() - MONITORING_SIGNAL_DAYS * DAY_MS), [row.id])]);
    return Ok({
      ...row,
      createdBy: { agentId: createdBy, displayName: names.get(createdBy) ?? null },
      previousKeyValidUntil: previousKeyValidUntil !== null && previousKeyValidUntil > now ? previousKeyValidUntil : null,
      ignored: ignored.get(row.id) ?? 0,
    });
  }
}

/** The signals of a connection, the newest first, or only the ignored ones, for who publishes. */
export class ListMonitoringSignals {
  constructor(private readonly deps: MonitoringReadingDeps) {}

  async execute({ actor, connectionId, ignoredOnly = false, ...page }: { readonly actor: ActorRef; readonly connectionId: string; readonly ignoredOnly?: boolean | undefined } & PageQuery): Promise<
    Result<{ readonly items: readonly MonitoringSignalView[]; readonly nextCursor: string | null }, MonitoringNotAllowedError | MonitoringConnectionNotFoundError | InvalidListQueryError>
  > {
    const { bulletins, policy, reader, signals } = this.deps;
    const allowed = policy.mayRead(actor);
    if (allowed.isErr()) return allowed;
    const bounds = pageBounds(page);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const found = await findConnection(reader, connectionId);
    if (found.isErr()) return found;
    const { limit, after } = bounds;
    const { items, nextCursor } = pageOf(await signals.page({ connectionId: found.unwrap().id, ignoredOnly, limit: limit + 1, ...(after === undefined ? {} : { after }) }), limit);
    const titles = await bulletins.titlesOf([...new Set(items.flatMap(({ outcome }) => outcome?.bulletinId ?? []))]);
    const outcomeOf = ({ did, bulletinId, left }: SignalOutcome): SignalOutcomeView => {
      const title = bulletinId === null ? undefined : titles.get(bulletinId);
      return { did, bulletin: bulletinId === null || title === undefined ? null : { id: bulletinId, title }, left };
    };
    const viewOf = ({ id, receivedAt, kind, content, ignored, outcome }: MonitoringSignal): MonitoringSignalView => ({
      ...{ id, receivedAt, kind, word: content?.word ?? null, services: content?.services ?? [], ignored },
      outcome: outcome === null ? null : outcomeOf(outcome),
    });
    return Ok({ items: items.map(viewOf), nextCursor });
  }
}
