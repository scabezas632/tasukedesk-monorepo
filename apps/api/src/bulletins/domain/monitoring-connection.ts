import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, None, Ok, Some } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { InvalidMonitoringConnectionDataError, MonitoringConnectionRevokedError } from './monitoring.errors.js';

/** The tools the panel has steps for, and any other that can call a web address. It never decides how a signal is read: its shape does. */
export const MONITORING_TOOLS = ['NEW_RELIC', 'DATADOG', 'GRAFANA', 'ALERTMANAGER', 'OTHER'] as const;
export type MonitoringTool = (typeof MONITORING_TOOLS)[number];

/** The tools that send a format of their own, where a label of each alert names the service (ADR-0173 §6). */
const LABELLED: ReadonlySet<MonitoringTool> = new Set(['GRAFANA', 'ALERTMANAGER']);
export const DEFAULT_SERVICE_LABEL = 'service';
/** How long the previous key still works after a change, so the tool is updated without losing an alert. */
const PREVIOUS_KEY_MS = 24 * 3_600_000;
const MAX_TEXT = 100;
const PREFIX = /^[0-9a-f]{16}$/;
const SHA256_HEX = /^[0-9a-f]{64}$/;

/** What is kept of a key `tsm_<prefix>_<secret>`: the part that finds it and the SHA-256 (hex) of its secret. The key itself is shown once and kept nowhere. */
export interface MonitoringKey {
  readonly prefix: string;
  readonly secretHash: string;
}

export interface MonitoringConnectionSnapshot {
  readonly id: string;
  readonly version: number;
  readonly tool: MonitoringTool;
  /** Free text of an administrator: never in an event or a log. */
  readonly name: string;
  /** `null` for a tool whose message says the services by itself. */
  readonly serviceLabel: string | null;
  readonly key: MonitoringKey & { readonly createdAt: Date };
  readonly previousKey: (MonitoringKey & { readonly validUntil: Date }) | null;
  readonly createdBy: string;
  readonly createdAt: Date;
  readonly revokedAt: Date | null;
}

export interface NewMonitoringConnection {
  readonly tool: MonitoringTool;
  readonly name: string;
  readonly serviceLabel?: string | undefined;
  readonly key: MonitoringKey;
  /** The administrator of the organization who created it. */
  readonly createdBy: string;
}

type Refused = InvalidMonitoringConnectionDataError | MonitoringConnectionRevokedError;

/** Trimmed and in one Unicode form, 1 to 100 characters; `undefined` when it cannot be. */
const textOf = (raw: string): string | undefined => {
  const text = raw.trim().normalize('NFC');
  return text === '' || characterCount(text) > MAX_TEXT ? undefined : text;
};

function labelOf(tool: MonitoringTool, raw: string | undefined, current: string | null): Result<string | null, InvalidMonitoringConnectionDataError> {
  if (raw === undefined) return Ok(current);
  const label = LABELLED.has(tool) ? textOf(raw) : undefined;
  return label === undefined ? Err(new InvalidMonitoringConnectionDataError('serviceLabel')) : Ok(label);
}

/** The adapter mints the keys, so one of another shape is a fault, not something a person typed. */
function assertKey({ prefix, secretHash }: MonitoringKey): void {
  if (!PREFIX.test(prefix) || !SHA256_HEX.test(secretHash)) throw new Error('The key of a monitoring connection is malformed');
}

/**
 * ADR-0173 §6: a monitoring tool of the organization that sends its alerts here. One per tool, never one per service. Its key only sends signals: it reads and publishes nothing.
 * Its events carry ids and the public part of a key.
 */
export class MonitoringConnection extends AggregateRoot<string> {
  private constructor(private state: MonitoringConnectionSnapshot) {
    super(state.id, state.version);
  }

  static create(input: NewMonitoringConnection, ctx: DomainContext): Result<MonitoringConnection, InvalidMonitoringConnectionDataError> {
    assertKey(input.key);
    const name = textOf(input.name);
    if (name === undefined) return Err(new InvalidMonitoringConnectionDataError('name'));
    const label = labelOf(input.tool, input.serviceLabel, LABELLED.has(input.tool) ? DEFAULT_SERVICE_LABEL : null);
    if (label.isErr()) return label;
    const connection = new MonitoringConnection({
      id: ctx.nextId(),
      version: 0,
      tool: input.tool,
      name,
      serviceLabel: label.unwrap(),
      key: { prefix: input.key.prefix, secretHash: input.key.secretHash, createdAt: ctx.now },
      previousKey: null,
      createdBy: input.createdBy,
      createdAt: ctx.now,
      revokedAt: null,
    });
    connection.emit('created', { prefix: input.key.prefix }, ctx);
    return Ok(connection);
  }

  static fromSnapshot(snapshot: MonitoringConnectionSnapshot): MonitoringConnection {
    return new MonitoringConnection({ ...snapshot });
  }

  /** `serviceLabel` left out keeps the one it has. */
  change(input: { readonly name: string; readonly serviceLabel?: string | undefined }, ctx: DomainContext): Result<void, Refused> {
    if (this.state.revokedAt !== null) return Err(new MonitoringConnectionRevokedError());
    const name = textOf(input.name);
    if (name === undefined) return Err(new InvalidMonitoringConnectionDataError('name'));
    const label = labelOf(this.state.tool, input.serviceLabel, this.state.serviceLabel);
    if (label.isErr()) return label;
    const serviceLabel = label.unwrap();
    if (name === this.state.name && serviceLabel === this.state.serviceLabel) return Ok(undefined);
    this.state = { ...this.state, name, serviceLabel };
    this.emit('changed', {}, ctx);
    return Ok(undefined);
  }

  /** The key it had works until the moment answered; one before that ends now, so two work at most. */
  rotateKey(key: MonitoringKey, ctx: DomainContext): Result<Date, MonitoringConnectionRevokedError> {
    assertKey(key);
    if (this.state.revokedAt !== null) return Err(new MonitoringConnectionRevokedError());
    const { prefix, secretHash } = this.state.key;
    const validUntil = new Date(ctx.now.getTime() + PREVIOUS_KEY_MS);
    this.state = { ...this.state, key: { prefix: key.prefix, secretHash: key.secretHash, createdAt: ctx.now }, previousKey: { prefix, secretHash, validUntil } };
    this.emit('key-rotated', { prefix: key.prefix }, ctx);
    return Ok(validUntil);
  }

  /** Idempotent: without a previous key that still works there is nothing to end. */
  endPreviousKey(ctx: DomainContext): Result<void, MonitoringConnectionRevokedError> {
    if (this.state.revokedAt !== null) return Err(new MonitoringConnectionRevokedError());
    if (this.state.previousKey === null || this.state.previousKey.validUntil <= ctx.now) return Ok(undefined);
    this.state = { ...this.state, previousKey: null };
    this.emit('previous-key-ended', {}, ctx);
    return Ok(undefined);
  }

  /** Ends every key at once. Idempotent, and it cannot be undone. */
  revoke(ctx: DomainContext): void {
    if (this.state.revokedAt !== null) return;
    this.state = { ...this.state, previousKey: null, revokedAt: ctx.now };
    this.emit('revoked', {}, ctx);
  }

  get isRevoked(): boolean {
    return this.state.revokedAt !== null;
  }

  /** The hash the secret of the key with this prefix must have, `None` when that key does not work now. */
  secretHashOf(prefix: string, now: Date): Option<string> {
    const { key, previousKey, revokedAt } = this.state;
    if (revokedAt !== null) return None;
    if (prefix === key.prefix) return Some(key.secretHash);
    return previousKey !== null && prefix === previousKey.prefix && now < previousKey.validUntil ? Some(previousKey.secretHash) : None;
  }

  toSnapshot(): MonitoringConnectionSnapshot {
    return { ...this.state, version: this.version };
  }

  get hasChanges(): boolean {
    return this.peekEvents().length > 0;
  }

  private emit(what: 'created' | 'changed' | 'key-rotated' | 'previous-key-ended' | 'revoked', payload: Record<string, unknown>, ctx: DomainContext): void {
    this.record(eventOf(`bulletins.monitoring-connection-${what}`, { type: 'MonitoringConnection', id: this.id, productId: null }, { connectionId: this.id, ...payload }, ctx));
  }
}
