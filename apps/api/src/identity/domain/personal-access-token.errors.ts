import { DomainError } from '../../shared/kernel/domain-error.js';

// ADR-0131. Messages name fields and ids only: never a token name (free text), a token or a hash (golden rules 7 and 10).

export class PersonalAccessTokenNotFoundError extends DomainError {
  readonly code = 'PERSONAL_ACCESS_TOKEN_NOT_FOUND';
  constructor(tokenId: string) {
    super(`Personal access token ${tokenId} does not exist`);
  }
}

export class InvalidPersonalAccessTokenDataError extends DomainError {
  readonly code = 'INVALID_PERSONAL_ACCESS_TOKEN_DATA';
  constructor(readonly field: 'name' | 'agentId' | 'prefix' | 'secretHash' | 'expiresAt' | 'expiresInDays') {
    super(`Invalid personal access token data: ${field}`, { problemField: { field } });
  }
}

/** ADR-0131 §4: the organization has not turned personal access tokens on (they are off by default), so none is created. Listing and revoking still work. */
export class PersonalAccessTokensDisabledError extends DomainError {
  readonly code = 'PERSONAL_ACCESS_TOKENS_DISABLED';
  constructor() {
    super('Personal access tokens are not enabled for this organization');
  }
}

/** ADR-0131 §4: an agent holds at most this many active tokens. */
export class PersonalAccessTokenLimitReachedError extends DomainError {
  readonly code = 'PERSONAL_ACCESS_TOKEN_LIMIT_REACHED';
  constructor(readonly limit: number) {
    super(`An agent can hold at most ${String(limit)} active personal access tokens`);
  }
}

/** ADR-0131 §5: a request authenticated with a personal access token cannot create, list or revoke personal access tokens: that is done from the panel only. */
export class PersonalAccessTokenNotAllowedError extends DomainError {
  readonly code = 'PERSONAL_ACCESS_TOKEN_NOT_ALLOWED';
  constructor() {
    super('This action cannot be done with a personal access token');
  }
}
