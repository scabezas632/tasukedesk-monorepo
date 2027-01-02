import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import type { Result } from '../../../shared/kernel/result.js';
import type { InvalidPersonalDataRequestError, PersonalDataAddressTakenError } from '../../domain/privacy.errors.js';

/** What is corrected: a key that is not there stays as it was. */
export interface CorrectedDetails {
  readonly displayName?: string;
  readonly email?: string;
}

/** A contact as it was left. `changed`: whether anything of it was different. */
export interface ContactCorrection {
  readonly changed: boolean;
  readonly displayName: string;
  readonly email: string;
  readonly previousEmail: string;
}

export type CorrectionRefusal = InvalidPersonalDataRequestError | PersonalDataAddressTakenError | ConcurrencyError;

/** Implemented by the contacts context (ADR-0191 §5). */
export interface ContactCorrector {
  /**
   * By contact, the names of the products and groups that sign them in, in order and each once: the next time they come in, what the product says replaces what is here. One that
   * does not exist is left out.
   */
  comeFrom(contactIds: readonly string[]): Promise<ReadonlyMap<string, readonly string[]>>;
  /** It joins the unit of work it is called in. An address that another contact has is refused. */
  correct(contactId: string, details: CorrectedDetails, ctx: DomainContext): Promise<Result<ContactCorrection, CorrectionRefusal>>;
}

/** Implemented by the ticketing context (ADR-0191 §5): the copy of the name and the address that each ticket keeps. It joins the unit of work it is called in. */
export interface TicketCorrector {
  /**
   * In every ticket of the contact, ended and frozen ones too, never in an erased one; it answers how many were different. No reply goes to `from` any more: it leaves the e-mail
   * threads of their tickets, and `to` takes its place where they are in copy of somebody else.
   */
  correct(contactId: string, details: { readonly displayName?: string; readonly email?: { readonly from: string; readonly to: string } }): Promise<number>;
}
