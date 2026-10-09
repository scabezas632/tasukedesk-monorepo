import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { isCanonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidTeamDataError, TeamMemberAlreadyExistsError, TeamMemberNotFoundError } from './team.errors.js';

export interface TeamSnapshot {
  id: string;
  version: number;
  productId: string;
  /** Free text chosen by a product admin: never in events or logs. */
  name: string;
  /** The rung of the support chain (ADR-0019). Level 1 is the help desk; `isHelpDesk` is derived, never stored. */
  level: number;
  /** Agent ids. Each holds at least AGENT in `productId`; the use case that adds one checks it (ADR-0017). */
  members: string[];
}

export interface CreateTeamInput {
  readonly productId: string;
  readonly name: string;
  readonly level: number;
}

export const HELP_DESK_LEVEL = 1;

export const TEAM_CREATED = 'products.team-created';
export const TEAM_LEVEL_CHANGED = 'products.team-level-changed';
export const TEAM_MEMBER_ADDED = 'products.team-member-added';
export const TEAM_MEMBER_REMOVED = 'products.team-member-removed';

const MAX_NAME = 100;
const isLevel = (level: number): boolean => Number.isSafeInteger(level) && level >= 1;

/**
 * A group of people of one product (ADR-0019). It is its own aggregate: it references the product by id and holds only
 * its members, so changing one team never rewrites the product. What spans teams (one help desk per product, ADR-0025)
 * is decided by the use cases and backed by a unique index; what no aggregate can know (members' roles, tickets owned)
 * arrives through ports. Events carry ids and levels only.
 */
export class Team extends AggregateRoot<string> {
  private constructor(private state: TeamSnapshot) {
    super(state.id, state.version);
  }

  static create(input: CreateTeamInput, ctx: DomainContext): Result<Team, InvalidTeamDataError> {
    const name = input.name.trim().normalize('NFC');
    if (!isCanonicalUuid(input.productId)) return Err(new InvalidTeamDataError('productId'));
    if (name === '' || characterCount(name) > MAX_NAME) return Err(new InvalidTeamDataError('name'));
    if (!isLevel(input.level)) return Err(new InvalidTeamDataError('level'));
    const team = new Team({ id: ctx.nextId(), version: 0, productId: input.productId, name, level: input.level, members: [] });
    team.emit(TEAM_CREATED, { level: input.level }, ctx);
    return Ok(team);
  }

  static fromSnapshot(snapshot: TeamSnapshot): Team {
    return new Team({ ...snapshot, members: [...snapshot.members] });
  }

  get productId(): string {
    return this.state.productId;
  }

  isHelpDesk(): boolean {
    return this.state.level === HELP_DESK_LEVEL;
  }

  hasMember(agentId: string): boolean {
    return this.state.members.includes(agentId);
  }

  /** Idempotent: the same level changes nothing and records nothing. Whether the move is allowed (one help desk, tickets owned) is the use case's call. */
  changeLevel(level: number, ctx: DomainContext): Result<void, InvalidTeamDataError> {
    if (!isLevel(level)) return Err(new InvalidTeamDataError('level'));
    const from = this.state.level;
    if (from === level) return Ok(undefined);
    this.state = { ...this.state, level };
    this.emit(TEAM_LEVEL_CHANGED, { from, to: level }, ctx);
    return Ok(undefined);
  }

  addMember(agentId: string, ctx: DomainContext): Result<void, InvalidTeamDataError | TeamMemberAlreadyExistsError> {
    if (!isCanonicalUuid(agentId)) return Err(new InvalidTeamDataError('agentId'));
    if (this.hasMember(agentId)) return Err(new TeamMemberAlreadyExistsError(this.id));
    this.state = { ...this.state, members: [...this.state.members, agentId] };
    this.emit(TEAM_MEMBER_ADDED, { agentId }, ctx);
    return Ok(undefined);
  }

  removeMember(agentId: string, ctx: DomainContext): Result<void, TeamMemberNotFoundError> {
    if (!this.hasMember(agentId)) return Err(new TeamMemberNotFoundError(this.id));
    this.state = { ...this.state, members: this.state.members.filter((m) => m !== agentId) };
    this.emit(TEAM_MEMBER_REMOVED, { agentId }, ctx);
    return Ok(undefined);
  }

  toSnapshot(): TeamSnapshot {
    return { ...this.state, version: this.version, members: [...this.state.members] };
  }

  private emit(type: string, payload: Record<string, unknown>, ctx: DomainContext): void {
    const { productId } = this.state;
    this.record(eventOf(type, { type: 'Team', id: this.id, productId }, { teamId: this.id, productId, ...payload }, ctx));
  }
}
