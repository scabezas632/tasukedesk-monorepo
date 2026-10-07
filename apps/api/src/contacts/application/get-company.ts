import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { CompanyNotFoundError } from '../domain/company.errors.js';
import type { CompanyAdministrationNotAllowedError } from '../domain/company.errors.js';
import type { CompanyAdministrationPolicy } from './company-administration.policy.js';
import type { CompanyReader, CompanyRow } from './ports/company.reader.js';

export interface GetCompanyQuery {
  readonly actor: ActorRef;
  /** The caller's text: it arrives in a path. */
  readonly companyId: string;
}

export type GetCompanyError = CompanyAdministrationNotAllowedError | CompanyNotFoundError;

/**
 * One company, as a platform admin or a PRODUCT_ADMIN of any product reads it (ADR-0032, ADR-0036). The policy decides first, so a company that does not exist is no oracle for anybody else. The id is the caller's text, so
 * any spelling of a valid id finds the company, a value that is not an id never reaches the store, and the error never repeats what was typed.
 */
export class GetCompany {
  constructor(
    private readonly reader: CompanyReader,
    private readonly policy: CompanyAdministrationPolicy,
  ) {}

  async execute(query: GetCompanyQuery): Promise<Result<CompanyRow, GetCompanyError>> {
    const allowed = this.policy.checkRead(query.actor);
    if (allowed.isErr()) return allowed;
    const id = canonicalUuid(query.companyId);
    const found = id === undefined ? undefined : await this.reader.findById(id);
    return found === undefined || found.isNone() ? Err(new CompanyNotFoundError(id ?? 'unknown')) : Ok(found.unwrap());
  }
}
