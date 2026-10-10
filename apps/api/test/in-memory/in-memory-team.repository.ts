import { HELP_DESK_LEVEL, Team } from '../../src/products/domain/team.js';
import type { TeamSnapshot } from '../../src/products/domain/team.js';
import { HelpDeskAlreadyExistsError } from '../../src/products/domain/team.errors.js';
import type { TeamRepository } from '../../src/products/domain/team.repository.js';
import { ConcurrencyError } from '../../src/shared/kernel/domain-error.js';
import type { DomainEvent } from '../../src/shared/kernel/domain-event.js';
import { Err, None, Ok, Some } from '../../src/shared/kernel/result.js';
import type { Option, Result } from '../../src/shared/kernel/result.js';
import { TenantRows } from './tenant-rows.js';

/** Same contract as the Mongo repository, including one level-1 team per product. */
export class InMemoryTeamRepository implements TeamRepository {
  private readonly rows = new TenantRows<TeamSnapshot>();
  readonly outbox: DomainEvent[] = [];

  findById(id: string): Promise<Option<Team>> {
    const row = this.rows.get(id);
    return Promise.resolve(row === undefined ? None : Some(Team.fromSnapshot(row)));
  }

  findHelpDesk(productId: string): Promise<Option<Team>> {
    const row = [...this.rows.values()].find((r) => r.productId === productId && r.level === HELP_DESK_LEVEL);
    return Promise.resolve(row === undefined ? None : Some(Team.fromSnapshot(row)));
  }

  findIdsByMember(agentId: string): Promise<readonly string[]> {
    return Promise.resolve([...this.rows.values()].filter((r) => r.members.includes(agentId)).map((r) => r.id));
  }

  save(team: Team): Promise<Result<void, ConcurrencyError | HelpDeskAlreadyExistsError>> {
    const snapshot = team.toSnapshot();
    if ((this.rows.get(snapshot.id)?.version ?? 0) !== snapshot.version) return Promise.resolve(Err(new ConcurrencyError('Team', snapshot.id)));
    const rival = [...this.rows.values()].some((r) => r.id !== snapshot.id && r.productId === snapshot.productId && r.level === HELP_DESK_LEVEL);
    if (snapshot.level === HELP_DESK_LEVEL && rival) return Promise.resolve(Err(new HelpDeskAlreadyExistsError(snapshot.productId)));
    this.rows.set(snapshot.id, { ...snapshot, version: snapshot.version + 1 });
    this.outbox.push(...team.pullEvents());
    return Promise.resolve(Ok(undefined));
  }

  /** Everything stored, for the in-memory read model (the reader of the teams is built over it). */
  snapshots(): TeamSnapshot[] {
    return [...this.rows.values()].map((row) => Team.fromSnapshot(row).toSnapshot());
  }

  clear(): void {
    this.rows.clear();
    this.outbox.length = 0;
  }
}
