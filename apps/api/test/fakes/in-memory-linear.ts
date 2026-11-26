import { createHash } from 'node:crypto';
import type { LinearConnectionAttempt, LinearConnectionAttemptStore, LinearConnectionSecrets } from '../../src/linear/application/ports/linear-connection-attempts.js';
import type { LinearAuthorizer, LinearCodeExchange, LinearTokenRefresh, LinearWorkspaceRead } from '../../src/linear/application/ports/linear-oauth.js';
import { LINEAR_CONNECTION_AGGREGATE, LinearConnection } from '../../src/linear/domain/linear-connection.js';
import type { LinearConnectionSnapshot } from '../../src/linear/domain/linear-connection.js';
import type { LinearConnectionRepository } from '../../src/linear/domain/linear-connection.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from '../in-memory/tenant-rows.js';

/** Same contract as the Mongo repository: one connection per organization, written and deleted conditionally on its version. */
export class InMemoryLinearConnectionRepository implements LinearConnectionRepository {
  private readonly rows = new TenantRows<LinearConnectionSnapshot>();
  readonly outbox: DomainEvent[] = [];
  /** Runs before the next write, once: a test plays a concurrent writer that wins the race. */
  beforeNextWrite: (() => void) | undefined;

  find(): Promise<Option<LinearConnection>> {
    const row = this.rows.values()[0];
    return Promise.resolve(row === undefined ? None : Some(LinearConnection.fromSnapshot(row)));
  }

  save(connection: LinearConnection): Promise<Result<void, ConcurrencyError>> {
    this.raceOnce();
    const snapshot = connection.toSnapshot();
    const stored = this.rows.get(snapshot.id);
    const stale = (stored?.version ?? 0) !== snapshot.version;
    const second = stored === undefined && this.rows.values().length > 0;
    if (stale || second) return Promise.resolve(Err(new ConcurrencyError(LINEAR_CONNECTION_AGGREGATE, snapshot.id)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...connection.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  delete(connection: LinearConnection): Promise<Result<void, ConcurrencyError>> {
    this.raceOnce();
    const stored = this.rows.get(connection.id);
    if (stored === undefined || stored.version !== connection.version) return Promise.resolve(Err(new ConcurrencyError(LINEAR_CONNECTION_AGGREGATE, connection.id)));
    this.rows.delete(connection.id);
    this.outbox.push(...connection.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** The stored connection of the current organization, as it is (for tests). */
  stored(): LinearConnectionSnapshot | undefined {
    return this.rows.values()[0];
  }

  /** Writes a row as it is, bypassing the version check (a concurrent writer of a test). */
  overwrite(snapshot: LinearConnectionSnapshot): void {
    this.rows.set(snapshot.id, snapshot);
  }

  private raceOnce(): void {
    const race = this.beforeNextWrite;
    this.beforeNextWrite = undefined;
    race?.();
  }
}

/** Same contract as the Mongo store: atomic, single-use, bound to the agent, expiring. */
export class InMemoryLinearConnectionAttemptStore implements LinearConnectionAttemptStore {
  private readonly rows = new TenantRows<{ attempt: LinearConnectionAttempt; consumed: boolean }>();

  /** Like Mongo's duplicate `_id`: a second save of one state is refused, so it never resets a consumed attempt. */
  save(attempt: LinearConnectionAttempt): Promise<void> {
    if (this.rows.get(attempt.stateHash) !== undefined) return Promise.reject(new Error('InMemoryLinearConnectionAttemptStore: an attempt of this state already exists'));
    this.rows.set(attempt.stateHash, { attempt, consumed: false });
    return Promise.resolve();
  }

  consume(stateHash: string, agentId: string, now: Date): Promise<Option<LinearConnectionAttempt>> {
    const row = this.rows.get(stateHash);
    if (row === undefined || row.consumed || row.attempt.agentId !== agentId || row.attempt.expiresAt.getTime() <= now.getTime()) return Promise.resolve(None);
    row.consumed = true;
    return Promise.resolve(Some(row.attempt));
  }

  all(): LinearConnectionAttempt[] {
    return this.rows.values().map((row) => row.attempt);
  }
}

/** Predictable randomness: `random-1`, `random-2`... and readable challenges; digests are real SHA-256. */
export class FakeLinearSecrets implements LinearConnectionSecrets {
  private next = 0;

  random(): string {
    this.next += 1;
    return `random-${this.next}`;
  }

  challengeOf(verifier: string): string {
    return `challenge(${verifier})`;
  }

  digestOf(value: string): string {
    return createHash('sha256').update(value).digest('hex');
  }
}

/** A Linear OAuth app that answers what the test says and remembers what it was asked (never a real call). */
export class FakeLinearAuthorizer implements LinearAuthorizer {
  configured = true;
  exchangeAnswer: LinearCodeExchange = { kind: 'OK', accessToken: 'access-1', refreshToken: 'refresh-1', expiresInSeconds: 86_399 };
  workspaceAnswer: LinearWorkspaceRead = { kind: 'OK', appActorId: 'app-user-1', workspace: { id: 'org-1', name: 'Acme', urlKey: 'acme' } };
  /** The answers of the next refreshes, in order; the last one repeats. */
  refreshAnswers: LinearTokenRefresh[] = [{ kind: 'OK', accessToken: 'access-2', refreshToken: 'refresh-2', expiresInSeconds: 86_399 }];
  revokeAnswer = true;
  readonly exchanges: Array<{ code: string; codeVerifier: string }> = [];
  readonly refreshes: string[] = [];
  readonly revoked: Array<{ token: string; hint: string }> = [];
  readonly workspaceReads: string[] = [];

  authorizationUrl(input: { readonly state: string; readonly codeChallenge: string }): string {
    return `https://linear.example/oauth/authorize?state=${input.state}&code_challenge=${input.codeChallenge}`;
  }

  exchange(input: { readonly code: string; readonly codeVerifier: string }): Promise<LinearCodeExchange> {
    this.exchanges.push({ ...input });
    return Promise.resolve(this.exchangeAnswer);
  }

  refresh(refreshToken: string): Promise<LinearTokenRefresh> {
    this.refreshes.push(refreshToken);
    const answer = this.refreshAnswers.length > 1 ? this.refreshAnswers.shift() : this.refreshAnswers[0];
    if (answer === undefined) throw new Error('FakeLinearAuthorizer: no refresh answer');
    return Promise.resolve(answer);
  }

  readWorkspace(accessToken: string): Promise<LinearWorkspaceRead> {
    this.workspaceReads.push(accessToken);
    return Promise.resolve(this.workspaceAnswer);
  }

  revoke(token: string, hint: 'access_token' | 'refresh_token'): Promise<boolean> {
    this.revoked.push({ token, hint });
    return Promise.resolve(this.revokeAnswer);
  }
}
