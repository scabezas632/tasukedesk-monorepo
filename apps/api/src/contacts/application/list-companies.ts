import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { CompanyAdministrationNotAllowedError } from '../domain/company.errors.js';
import type { CompanyAdministrationPolicy } from './company-administration.policy.js';
import type { CompanyReader, CompanyRow } from './ports/company.reader.js';

export interface ListCompaniesQuery {
  readonly actor: ActorRef;
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

export interface CompanyPage {
  readonly items: readonly CompanyRow[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

export type ListCompaniesError = CompanyAdministrationNotAllowedError | InvalidListQueryError;

/**
 * The registry of companies, newest first, a page at a time (ADR-0032, docs/04 "Administración de la configuración"): it is shared by every product, so it is read by whoever
 * keeps it, a platform admin, and by any agent that holds a role in some product (`CompanyAdministrationPolicy.checkRead`, ADR-0036); a company's name and domains are not ticket content nor personal data. The policy decides before anything is
 * read. The pages are keyset pages on the id, which no write changes. It writes nothing.
 */
export class ListCompanies {
  constructor(
    private readonly reader: CompanyReader,
    private readonly policy: CompanyAdministrationPolicy,
  ) {}

  async execute(query: ListCompaniesQuery): Promise<Result<CompanyPage, ListCompaniesError>> {
    const allowed = this.policy.checkRead(query.actor);
    if (allowed.isErr()) return allowed;
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));

    const rows = await this.reader.page({ limit: bounds.limit + 1, ...(bounds.after === undefined ? {} : { after: bounds.after }) });
    return Ok(pageOf(rows, bounds.limit));
  }
}
