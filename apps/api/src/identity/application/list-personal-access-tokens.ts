import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { InvalidListQueryError } from '../domain/identity.errors.js';
import type { InsufficientRoleError } from '../domain/identity.errors.js';
import type { PersonalAccessTokenNotAllowedError } from '../domain/personal-access-token.errors.js';
import type { PersonalAccessTokenPolicy } from './personal-access-token.policy.js';
import type { PersonalAccessTokenReader, PersonalAccessTokenRow } from './ports/personal-access-token.reader.js';

export interface ListMyPersonalAccessTokensQuery {
  readonly actor: ActorRef;
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

export interface ListPersonalAccessTokensQuery extends ListMyPersonalAccessTokensQuery {
  /** Only the tokens of this agent. */
  readonly agentId?: string;
}

export interface PersonalAccessTokenPage {
  readonly items: readonly PersonalAccessTokenRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListPersonalAccessTokensError = InsufficientRoleError | PersonalAccessTokenNotAllowedError | InvalidListQueryError;

/**
 * ADR-0131 §4: the agent's own tokens, newest first, a page at a time, revoked and expired ones included (a revoked token stays listed with its instant). It works with the
 * switch off, so people can see and clean up what they hold. It reads no secret and no hash (golden rule 10): see `PersonalAccessTokenRow`.
 */
export class ListMyPersonalAccessTokens {
  constructor(
    private readonly reader: PersonalAccessTokenReader,
    private readonly policy: PersonalAccessTokenPolicy,
  ) {}

  async execute(query: ListMyPersonalAccessTokensQuery): Promise<Result<PersonalAccessTokenPage, ListPersonalAccessTokensError>> {
    const allowed = this.policy.ownTokens(query.actor);
    if (allowed.isErr()) return allowed;
    return pageOfTokens(this.reader, query, allowed.unwrap().agentId);
  }
}

/**
 * ADR-0131 §4: the tokens of every agent of the organization, newest first, for its administrator, who can narrow to one agent. An agent id that is not an id answers an
 * empty page. It works with the switch off.
 */
export class ListPersonalAccessTokens {
  constructor(
    private readonly reader: PersonalAccessTokenReader,
    private readonly policy: PersonalAccessTokenPolicy,
  ) {}

  async execute(query: ListPersonalAccessTokensQuery): Promise<Result<PersonalAccessTokenPage, ListPersonalAccessTokensError>> {
    const allowed = this.policy.administer(query.actor);
    if (allowed.isErr()) return allowed;
    return pageOfTokens(this.reader, query, query.agentId === undefined ? undefined : (canonicalUuid(query.agentId) ?? query.agentId)); // the reader answers nothing for what is not an id
  }
}

async function pageOfTokens(reader: PersonalAccessTokenReader, query: ListMyPersonalAccessTokensQuery, agentId: string | undefined): Promise<Result<PersonalAccessTokenPage, InvalidListQueryError>> {
  const bounds = pageBounds(query);
  if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
  const rows = await reader.page({ limit: bounds.limit + 1, ...(bounds.after === undefined ? {} : { after: bounds.after }), ...(agentId === undefined ? {} : { agentId }) });
  return Ok(pageOf(rows, bounds.limit));
}
