import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { normalizeDomain } from './company-domain.js';
import { FreeEmailDomainNotAllowedError, InvalidCompanyDataError } from './company.errors.js';
import type { FreeEmailProviders } from './free-email-providers.js';

export interface CompanySnapshot {
  id: string;
  version: number;
  /** Free text chosen by a platform admin: never in events or logs. */
  name: string;
  /** Normalized e-mail domains (`normalizeDomain`): the people of the company write from them. Not personal data. */
  domains: string[];
}

export interface CreateCompanyInput {
  readonly name: string;
}

export const COMPANY_CREATED = 'contacts.company-created';
export const COMPANY_RENAMED = 'contacts.company-renamed';
export const COMPANY_DOMAIN_ADDED = 'contacts.company-domain-added';
export const COMPANY_DOMAIN_REMOVED = 'contacts.company-domain-removed';

const MAX_NAME = 200;
const MAX_DOMAINS = 50;

/** A name as it is kept and measured: no surrounding blanks, in one Unicode form, so 200 characters are 200 characters however the accents were typed. */
const cleanName = (name: string): string => name.trim().normalize('NFC');

/** What makes two names "the same company": letter case, surrounding blanks and the Unicode form of accents do not count. */
export const companyNameKey = (name: string): string => cleanName(name).toLowerCase();

/**
 * The company of a requester (docs/03). It is global, not per product: the same company can write to several products,
 * and an e-mail domain identifies it wherever the mail arrives. What spans companies (a name or a domain belongs to one
 * company only) is backed by unique indexes, not by loading the others. Events carry ids and a domain, never the name.
 */
export class Company extends AggregateRoot<string> {
  private constructor(private state: CompanySnapshot) {
    super(state.id, state.version);
  }

  static create(input: CreateCompanyInput, ctx: DomainContext): Result<Company, InvalidCompanyDataError> {
    const name = cleanName(input.name);
    if (name === '' || characterCount(name) > MAX_NAME) return Err(new InvalidCompanyDataError('name'));
    const company = new Company({ id: ctx.nextId(), version: 0, name, domains: [] });
    company.record(eventOf(COMPANY_CREATED, { type: 'Company', id: company.id, productId: null }, { companyId: company.id }, ctx));
    return Ok(company);
  }

  static fromSnapshot(snapshot: CompanySnapshot): Company {
    return new Company({ ...snapshot, domains: [...snapshot.domains] });
  }

  hasDomain(domain: string): boolean {
    const normalized = normalizeDomain(domain);
    return normalized !== undefined && this.state.domains.includes(normalized);
  }

  /**
   * A platform admin renames the company. The name follows the rules of the creation (trimmed, one Unicode form, 1 to 200 characters). Idempotent: the name it already has, however it
   * was typed, changes nothing and records nothing; a change of letter case only is a rename (the name is what people read, `companyNameKey` is what makes it unique). Whether ANOTHER
   * company has the name is the repository's call: its unique index decides. The event names the company, never the name (free text).
   */
  rename(raw: string, ctx: DomainContext): Result<void, InvalidCompanyDataError> {
    const name = cleanName(raw);
    if (name === '' || characterCount(name) > MAX_NAME) return Err(new InvalidCompanyDataError('name'));

    if (name === this.state.name) return Ok(undefined);
    this.state = { ...this.state, name };
    this.record(eventOf(COMPANY_RENAMED, { type: 'Company', id: this.id, productId: null }, { companyId: this.id }, ctx));
    return Ok(undefined);
  }

  /**
   * Idempotent: a domain the company already has changes nothing and records nothing. A free mailbox provider is refused
   * (it identifies nobody). Whether ANOTHER company has the domain is the repository's call: its unique index decides.
   */
  addDomain(raw: string, providers: FreeEmailProviders, ctx: DomainContext): Result<void, InvalidCompanyDataError | FreeEmailDomainNotAllowedError> {
    const domain = normalizeDomain(raw);
    if (domain === undefined) return Err(new InvalidCompanyDataError('domain'));
    if (providers.has(domain)) return Err(new FreeEmailDomainNotAllowedError());
    if (this.state.domains.includes(domain)) return Ok(undefined);
    if (this.state.domains.length >= MAX_DOMAINS) return Err(new InvalidCompanyDataError('domain'));
    this.state = { ...this.state, domains: [...this.state.domains, domain] };
    this.record(eventOf(COMPANY_DOMAIN_ADDED, { type: 'Company', id: this.id, productId: null }, { companyId: this.id, domain }, ctx));
    return Ok(undefined);
  }

  /**
   * Takes a domain out (a platform admin). Idempotent, like adding one: a domain the company does not have changes nothing and records nothing. What is not a plain DNS name is refused
   * naming the field. A free mailbox provider is NOT refused here: the list of providers may have grown since the domain was added, and it must stay removable. The contacts already
   * linked to the company are not this aggregate's: the domain only found the company, the link is the contact's own (ADR-0032).
   */
  removeDomain(raw: string, ctx: DomainContext): Result<void, InvalidCompanyDataError> {
    const domain = normalizeDomain(raw);
    if (domain === undefined) return Err(new InvalidCompanyDataError('domain'));
    if (!this.state.domains.includes(domain)) return Ok(undefined);
    this.state = { ...this.state, domains: this.state.domains.filter((d) => d !== domain) };
    this.record(eventOf(COMPANY_DOMAIN_REMOVED, { type: 'Company', id: this.id, productId: null }, { companyId: this.id, domain }, ctx));
    return Ok(undefined);
  }

  toSnapshot(): CompanySnapshot {
    return { ...this.state, version: this.version, domains: [...this.state.domains] };
  }
}
