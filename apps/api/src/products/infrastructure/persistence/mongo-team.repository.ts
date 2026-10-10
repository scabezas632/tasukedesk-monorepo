import { AggregateWriter } from '../../../shared/infrastructure/persistence/aggregate-writer.js';
import { isDuplicateKey } from '../../../shared/infrastructure/persistence/mongo-errors.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { Err, None, Some } from '../../../shared/kernel/result.js';
import type { Option, Result } from '../../../shared/kernel/result.js';
import { HelpDeskAlreadyExistsError } from '../../domain/team.errors.js';
import { HELP_DESK_LEVEL, Team } from '../../domain/team.js';
import type { TeamRepository } from '../../domain/team.repository.js';
import { HELP_DESK_INDEX_KEY } from './team.schema.js';
import type { TeamDoc } from './team.schema.js';

const toAggregate = (doc: TeamDoc): Team =>
  Team.fromSnapshot({ id: fromBinary(doc._id), version: doc.version, productId: fromBinary(doc.productId), name: doc.name, level: doc.level, members: doc.members.map((m) => fromBinary(m)) });

/** A duplicate key on the help desk index (and no other): the one-level-1-team rule, decided by the database. */
function isHelpDeskConflict(error: unknown): boolean {
  if (!isDuplicateKey(error)) return false;
  const { keyPattern } = error as { keyPattern?: unknown };
  if (typeof keyPattern !== 'object' || keyPattern === null) return false; // without it the index cannot be told: a fault
  return JSON.stringify(Object.keys(keyPattern)) === JSON.stringify(Object.keys(HELP_DESK_INDEX_KEY));
}

export class MongoTeamRepository implements TeamRepository {
  constructor(
    private readonly teams: TenantScopedCollection<TeamDoc>,
    private readonly writer: AggregateWriter,
  ) {}

  async findById(id: string): Promise<Option<Team>> {
    const doc = await this.teams.findOne({ _id: toBinary(id) });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findHelpDesk(productId: string): Promise<Option<Team>> {
    const doc = await this.teams.findOne({ productId: toBinary(productId), level: HELP_DESK_LEVEL });
    return doc === null ? None : Some(toAggregate(doc));
  }

  async findIdsByMember(agentId: string): Promise<readonly string[]> {
    const docs = await this.teams.find({ members: toBinary(agentId) }, { projection: { _id: 1 } });
    return docs.map((doc) => fromBinary(doc._id));
  }

  async save(team: Team): Promise<Result<void, ConcurrencyError | HelpDeskAlreadyExistsError>> {
    const s = team.toSnapshot();
    const document = { _id: toBinary(s.id), productId: toBinary(s.productId), name: s.name, level: s.level, members: s.members.map((m) => toBinary(m)) };
    try {
      return await this.writer.saveAggregate(this.teams, team, { aggregateType: 'Team', document });
    } catch (error) {
      // The writer rethrows violations of indexes other than _id: only this repository knows what the help desk index means.
      if (isHelpDeskConflict(error)) return Err(new HelpDeskAlreadyExistsError(s.productId));
      throw error;
    }
  }
}
