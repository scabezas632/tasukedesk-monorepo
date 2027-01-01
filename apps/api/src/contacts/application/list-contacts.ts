import { pageBounds, pageOf } from '../../shared/application/page-query.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { InvalidListQueryError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { withCompanyNames } from './contact-entries.js';
import type { ContactEntry } from './contact-entries.js';
import { contactReadScopeOf } from './contact-read-scope.js';
import type { ContactReadPolicy } from './contact-read.policy.js';
import type { CompanyReader } from './ports/company.reader.js';
import type { ContactReader, ContactTextMatch } from './ports/contact.reader.js';
import type { HelpDeskDirectory } from './ports/help-desk.directory.js';

export interface ListContactsQuery {
  readonly actor: ActorRef;
  /** A name, a company or (for the help desk) an address, or the beginning of one. Only the search route takes one: it travels in a body, never in a URL. */
  readonly q?: string;
  /** Only the contacts known in this product, one where the agent holds a role (any other answers nothing). Any spelling of its id. */
  readonly productId?: string;
  /** Only the contacts of this company: any spelling of its id; what is not an id matches nothing. */
  readonly companyId?: string;
  /** Rows per page, 1 to 100; 25 when it is not given. */
  readonly limit?: number;
  /** Where the previous page ended: the `nextCursor` it answered. */
  readonly cursor?: string;
}

export interface ContactPage {
  readonly items: readonly ContactEntry[];
  /** Where the next page begins, or `null` when this one was the last. */
  readonly nextCursor: string | null;
}

/** The most companies a search by a company's name takes: a text that begins more names than this is too short to narrow anything. */
const MAX_COMPANIES = 50;
const EMPTY: ContactPage = { items: [], nextCursor: null };

/**
 * ADR-0057 `ListContacts`: the contacts the products of an agent know, newest first, a page at a time, with a search. The scope and what a search compares are the policy's
 * (`ContactReadPolicy`) and are part of the query: what the agent may not see is never read. The address is projected per contact, by the policy, and a text a specialist
 * types with the shape of an address answers an empty page without reading anything. Keyset pages on the id of the contact, which no write changes. It writes nothing.
 */
export class ListContacts {
  constructor(
    private readonly reader: ContactReader,
    private readonly companies: CompanyReader,
    private readonly helpDesks: HelpDeskDirectory,
    private readonly policy: ContactReadPolicy,
  ) {}

  async execute(query: ListContactsQuery): Promise<Result<ContactPage, InvalidListQueryError>> {
    const bounds = pageBounds(query);
    if (!bounds.ok) return Err(new InvalidListQueryError(bounds.field));
    const productId = query.productId === undefined ? undefined : canonicalUuid(query.productId);
    if (query.productId !== undefined && productId === undefined) return Err(new InvalidListQueryError('productId'));
    const fullScope = await contactReadScopeOf(query.actor, this.policy, this.helpDesks);
    // A product only takes contacts away: one the agent has no role in leaves nothing.
    const scope = productId === undefined ? fullScope : { ...fullScope, productIds: fullScope.productIds.filter((p) => p === productId), helpDeskProductIds: fullScope.helpDeskProductIds.filter((p) => p === productId) };
    if (scope.productIds.length === 0) return Ok(EMPTY); // no role in any product (or not in the one asked): nothing to read

    let match: ContactTextMatch | undefined;
    let emailProductIds: readonly string[] = []; // an address is compared only where the policy says (its help desk products), and only when the search has one
    if (query.q !== undefined) {
      const search = this.policy.searchOf(scope, query.q);
      if (search === undefined) return Ok(EMPTY); // nothing may be compared: the same answer whatever is stored
      const companyIds = search.companyText === undefined ? [] : await this.companies.idsByNamePrefix(search.companyText, MAX_COMPANIES);
      match = { nameTerms: search.nameTerms, companyIds, ...(search.emailPrefix === undefined ? {} : { emailPrefix: search.emailPrefix }) };
      emailProductIds = (search.emailProductIds ?? []).filter((p) => scope.helpDeskProductIds.includes(p)); // never wider than the (possibly narrowed) scope
    }
    const rows = await this.reader.page({
      productIds: scope.productIds,
      emailProductIds,
      limit: bounds.limit + 1,
      ...(bounds.after === undefined ? {} : { after: bounds.after }),
      ...(query.companyId === undefined ? {} : { companyId: query.companyId }),
      ...(match === undefined ? {} : { match }),
      // ADR-0191 §5: finding a contact by its name or its company would tell what is withheld of it.
      ...(scope.readsFrozen || (match === undefined && query.companyId === undefined) ? {} : { withoutFrozen: true }),
    });
    const page = pageOf(rows, bounds.limit);
    // Projected against the agent's whole scope, as `GetContact` does: narrowing the list to a product changes which contacts are listed, never what each one shows.
    const items = await withCompanyNames(page.items.map((row) => this.policy.project(fullScope, row)), this.companies);
    return Ok({ items, nextCursor: page.nextCursor });
  }
}
