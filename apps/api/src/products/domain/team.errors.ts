import { DomainError } from '../../shared/kernel/domain-error.js';

// Messages name fields and ids only: never a team name (free text) or anything about a person (golden rule 7).

export class TeamNotFoundError extends DomainError {
  readonly code = 'TEAM_NOT_FOUND';
  constructor(teamId: string) {
    super(`Team ${teamId} does not exist`);
  }
}

export class InvalidTeamDataError extends DomainError {
  readonly code = 'INVALID_TEAM_DATA';
  constructor(readonly field: 'name' | 'productId' | 'level' | 'agentId') {
    super(`Invalid team data: ${field}`, { problemField: { field } });
  }
}

/** ADR-0025: a product has exactly one level-1 team. Raised by the use cases and, under a race, by the repository's unique index. */
export class HelpDeskAlreadyExistsError extends DomainError {
  readonly code = 'HELP_DESK_ALREADY_EXISTS';
  constructor(productId: string) {
    super(`Product ${productId} already has its level-1 team`);
  }
}

/** ADR-0025: the help desk that owns tickets cannot be moved to another level, or those tickets would have an owner that is no longer level 1. */
export class TeamOwnsTicketsError extends DomainError {
  readonly code = 'TEAM_OWNS_TICKETS';
  constructor(teamId: string) {
    super(`Team ${teamId} owns tickets and cannot change level`);
  }
}

export class TeamMemberAlreadyExistsError extends DomainError {
  readonly code = 'TEAM_MEMBER_ALREADY_EXISTS';
  constructor(teamId: string) {
    super(`The agent already belongs to team ${teamId}`);
  }
}

export class TeamMemberNotFoundError extends DomainError {
  readonly code = 'TEAM_MEMBER_NOT_FOUND';
  constructor(teamId: string) {
    super(`The agent does not belong to team ${teamId}`);
  }
}

/**
 * ADR-0017: a team member holds at least AGENT in the team's product. Also raised for an agent that does not exist or is
 * inactive: from the product admin's side they are all "not an agent of this product", and no more is said about who exists.
 */
export class MemberNotInProductError extends DomainError {
  readonly code = 'MEMBER_NOT_IN_PRODUCT';
  constructor(productId: string) {
    super(`The agent does not hold a role in product ${productId}`);
  }
}
