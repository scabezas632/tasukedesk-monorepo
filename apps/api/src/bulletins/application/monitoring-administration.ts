import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContext, DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { MonitoringConnection } from '../domain/monitoring-connection.js';
import type { MonitoringTool } from '../domain/monitoring-connection.js';
import type { MonitoringConnectionRepository } from '../domain/monitoring-connection.repository.js';
import { MonitoringConnectionLimitReachedError, MonitoringConnectionNotFoundError } from '../domain/monitoring.errors.js';
import type { InvalidMonitoringConnectionDataError, MonitoringConnectionRevokedError, MonitoringNotAllowedError } from '../domain/monitoring.errors.js';
import type { MonitoringPolicy } from './monitoring.policy.js';
import type { MonitoringKeySecrets } from './ports/monitoring-key-secrets.js';

/** One connection per tool, so a few are plenty. The ones revoked do not count. */
export const MAX_MONITORING_CONNECTIONS = 20;

export interface MonitoringAdministrationDeps {
  readonly connections: MonitoringConnectionRepository;
  readonly secrets: MonitoringKeySecrets;
  readonly policy: MonitoringPolicy;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

interface Command {
  readonly actor: ActorRef;
  readonly correlationId?: string;
}
type ConnectionCommand = Command & { readonly connectionId: string };
/** `keyPrefix`: the current key as whoever asks sees it, named by the part of it that is no secret. */
type KeyCommand = ConnectionCommand & { readonly keyPrefix: string };

type Refusal = MonitoringNotAllowedError | MonitoringConnectionNotFoundError | ConcurrencyError;

/** Policy first, store second: the connection is loaded, decides, and is saved under its version only when it changed. */
async function change<T, E>(
  deps: MonitoringAdministrationDeps,
  { actor, connectionId, correlationId }: ConnectionCommand,
  decide: (connection: MonitoringConnection, ctx: DomainContext) => Result<T, E>,
): Promise<Result<T, E | Refusal>> {
  const allowed = deps.policy.mayConnect(actor);
  if (allowed.isErr()) return allowed;
  const id = canonicalUuid(connectionId);
  if (id === undefined) return Err(new MonitoringConnectionNotFoundError());
  const ctx = deps.contexts.create({ actor, correlationId });
  return deps.unitOfWork.run(async (): Promise<Result<T, E | Refusal>> => {
    const found = await deps.connections.findById(id);
    if (found.isNone()) return Err(new MonitoringConnectionNotFoundError());
    const connection = found.unwrap();
    const decided = decide(connection, ctx);
    if (decided.isErr() || !connection.hasChanges) return decided;
    const saved = await deps.connections.save(connection);
    return saved.isErr() ? saved : decided;
  });
}

/** Whether somebody changed the key that whoever asks sees: what they ask is about another one, so nothing is done. A revoked connection has its own answer. */
const changedMeanwhile = (connection: MonitoringConnection, keyPrefix: string): boolean => !connection.isRevoked && connection.toSnapshot().key.prefix !== keyPrefix;

export interface CreatedMonitoringConnection {
  readonly connectionId: string;
  /** `tsm_<prefix>_<secret>`: the only time it exists in full. It is never stored nor logged. */
  readonly key: string;
}

export type CreateMonitoringConnectionError = MonitoringNotAllowedError | InvalidMonitoringConnectionDataError | MonitoringConnectionLimitReachedError | ConcurrencyError;

/** ADR-0173 §6: connects a tool. Its key only sends signals. */
export class CreateMonitoringConnection {
  constructor(private readonly deps: MonitoringAdministrationDeps) {}

  async execute(command: Command & { readonly tool: MonitoringTool; readonly name: string; readonly serviceLabel?: string | undefined }): Promise<Result<CreatedMonitoringConnection, CreateMonitoringConnectionError>> {
    const { connections, contexts, policy, secrets, unitOfWork } = this.deps;
    const { actor, tool, name, serviceLabel } = command;
    const allowed = policy.mayConnect(actor);
    if (allowed.isErr()) return allowed;
    if (actor.type !== 'AGENT') throw new Error('Only an agent connects a monitoring tool'); // the policy lets no other through
    const ctx = contexts.create({ actor, correlationId: command.correlationId });
    // The unit of work may run again after a transient failure: each run mints its own key, and only the one that commits reaches the caller.
    return unitOfWork.run(async (): Promise<Result<CreatedMonitoringConnection, CreateMonitoringConnectionError>> => {
      if ((await connections.countInUse()) >= MAX_MONITORING_CONNECTIONS) return Err(new MonitoringConnectionLimitReachedError(MAX_MONITORING_CONNECTIONS));
      const key = secrets.generate();
      const created = MonitoringConnection.create({ tool, name, serviceLabel, key, createdBy: actor.agentId }, ctx);
      if (created.isErr()) return created;
      const saved = await connections.save(created.unwrap());
      return saved.isErr() ? saved : Ok({ connectionId: created.unwrap().id, key: key.plaintext });
    });
  }
}

/** Its name, and the label that says the service. The tool it is does not change: another tool is another connection. */
export class ChangeMonitoringConnection {
  constructor(private readonly deps: MonitoringAdministrationDeps) {}

  execute(command: ConnectionCommand & { readonly name: string; readonly serviceLabel?: string | undefined }): Promise<Result<void, Refusal | InvalidMonitoringConnectionDataError | MonitoringConnectionRevokedError>> {
    return change(this.deps, command, (connection, ctx) => connection.change({ name: command.name, serviceLabel: command.serviceLabel }, ctx));
  }
}

export interface RotatedMonitoringKey {
  /** The new key, the only time it exists in full. */
  readonly key: string;
  /** Until when the previous one works, unless somebody ends it (`EndPreviousMonitoringKey`). */
  readonly previousKeyValidUntil: Date;
}

/**
 * Changes the key that whoever asks sees, named by its `keyPrefix`. If somebody changed it already, or the answer to them was lost and they try again, nothing changes: once more
 * would end the key that the tool still uses, and nobody would know.
 */
export class RotateMonitoringKey {
  constructor(private readonly deps: MonitoringAdministrationDeps) {}

  execute(command: KeyCommand): Promise<Result<RotatedMonitoringKey, Refusal | MonitoringConnectionRevokedError>> {
    return change(this.deps, command, (connection, ctx): Result<RotatedMonitoringKey, ConcurrencyError | MonitoringConnectionRevokedError> => {
      if (changedMeanwhile(connection, command.keyPrefix)) return Err(new ConcurrencyError('MonitoringConnection', connection.id));
      const key = this.deps.secrets.generate();
      return connection.rotateKey(key, ctx).map((previousKeyValidUntil) => ({ key: key.plaintext, previousKeyValidUntil }));
    });
  }
}

/**
 * For a key that leaked: the one before the key that whoever asks sees stops working now. Once somebody changed that key too, the previous one is the key they see, which their tool
 * may have by now, so nothing ends. Idempotent.
 */
export class EndPreviousMonitoringKey {
  constructor(private readonly deps: MonitoringAdministrationDeps) {}

  execute(command: KeyCommand): Promise<Result<void, Refusal | MonitoringConnectionRevokedError>> {
    return change(this.deps, command, (connection, ctx): Result<void, ConcurrencyError | MonitoringConnectionRevokedError> =>
      changedMeanwhile(connection, command.keyPrefix) ? Err(new ConcurrencyError('MonitoringConnection', connection.id)) : connection.endPreviousKey(ctx),
    );
  }
}

/** Ends every key of the connection, for good. Idempotent. */
export class RevokeMonitoringConnection {
  constructor(private readonly deps: MonitoringAdministrationDeps) {}

  execute(command: ConnectionCommand): Promise<Result<void, Refusal>> {
    return change(this.deps, command, (connection, ctx) => Ok(connection.revoke(ctx)));
  }
}
