import { DomainError } from '../../shared/kernel/domain-error.js';

/** A field of a bulletin that cannot be: names the field, never the value (golden rule 7). `drafts`: those that are joined to another, each once and never to itself. */
export class InvalidBulletinDataError extends DomainError {
  readonly code = 'INVALID_BULLETIN_DATA';
  constructor(readonly field: 'kind' | 'title' | 'text' | 'components' | 'audience' | 'stage' | 'startedAt' | 'startsAt' | 'endsAt' | 'visibleFrom' | 'drafts') {
    super(`Invalid bulletin data: ${field}`, { problemField: { field } });
  }
}

/** A draft that cannot be published yet: everything it lacks at once. */
export class BulletinIncompleteError extends DomainError {
  readonly code = 'BULLETIN_INCOMPLETE';
  constructor(readonly missing: readonly ('title' | 'components' | 'impact' | 'text' | 'audience' | 'startsAt' | 'endsAt')[]) {
    super('The bulletin is not complete enough to be published', { problemMembers: { missing: [...missing] } });
  }
}

/** ADR-0173 §9: a Lector writes no draft, and only a Publicador or the administrator of the organization reaches the customers. */
export class BulletinNotAllowedError extends DomainError {
  readonly code = 'BULLETIN_NOT_ALLOWED';
  constructor() {
    super('Not allowed to do this with a bulletin');
  }
}

export class BulletinNotFoundError extends DomainError {
  readonly code = 'BULLETIN_NOT_FOUND';
  constructor() {
    super('The bulletin does not exist');
  }
}

export class BulletinUpdateNotFoundError extends DomainError {
  readonly code = 'BULLETIN_UPDATE_NOT_FOUND';
  constructor() {
    super('The bulletin has no such update');
  }
}

/** What is only for a draft. */
export class BulletinPublishedError extends DomainError {
  readonly code = 'BULLETIN_PUBLISHED';
  constructor() {
    super('The bulletin is already published');
  }
}

/** What is only for a draft that nobody discarded: one that was stays in the history as it was. */
export class BulletinDiscardedError extends DomainError {
  readonly code = 'BULLETIN_DISCARDED';
  constructor() {
    super('The draft was discarded');
  }
}

/** What is only for a published one. */
export class BulletinNotPublishedError extends DomainError {
  readonly code = 'BULLETIN_NOT_PUBLISHED';
  constructor() {
    super('The bulletin is not published');
  }
}

export class BulletinClosedError extends DomainError {
  readonly code = 'BULLETIN_CLOSED';
  constructor() {
    super('The bulletin is closed');
  }
}

/** What is only of an incident: a maintenance happens to everybody it is for. */
export class BulletinNotAnIncidentError extends DomainError {
  readonly code = 'BULLETIN_NOT_AN_INCIDENT';
  constructor() {
    super('The bulletin is not an incident');
  }
}

export class BulletinDraftLimitReachedError extends DomainError {
  readonly code = 'BULLETIN_DRAFT_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`An organization keeps at most ${limit} drafts`);
  }
}

export class BulletinUpdateLimitReachedError extends DomainError {
  readonly code = 'BULLETIN_UPDATE_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`A bulletin has at most ${limit} updates`);
  }
}
