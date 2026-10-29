import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { normalizeDomain } from '../domain/company-domain.js';
import type { CompanyRepository } from '../domain/company.repository.js';
import { suggestedContactCount } from '../domain/company-suggestion.js';
import type { ContactRepository } from '../domain/contact.repository.js';
import type { FreeEmailProviders } from '../domain/free-email-providers.js';
import { loadContact } from './load-contact.js';
import type { CompanySuggestionStore } from './ports/company-suggestion.store.js';

/**
 * What to count again: a domain (added to or removed from a company; a row of the list, with the number it `known` so that an unchanged one writes nothing), or
 * the domain a contact's address has NOW (it was created, its address or its company changed).
 */
export type RefreshCompanySuggestionCommand = { readonly domain: string; readonly known?: number } | { readonly contactId: string };

/**
 * ADR-0092 §3: counts a domain again and writes the number whole into the read model of the suggestions: the contacts of exactly that domain without company
 * (`ContactRepository.countWithoutCompanyByDomain`, through the index of §1), or 0 for a free mailbox provider or a domain a company owns. Nothing is added or
 * taken away, so a repeated, late or reordered recount converges on the same row. A contact is counted by the domain it has when the recount runs: the events of
 * a change of address name the contact only (an address never travels, golden rule 7), so the domain it LEFT is put right when the list reads that row
 * (`ListCompanySuggestions`), or by the next recount of that domain. No actor and no event: the read model is not audited; the admin's decisions are. Never logs a
 * domain (it may be a person's own, ADR-0092 §4).
 */
export class RefreshCompanySuggestion {
  constructor(
    private readonly contacts: ContactRepository,
    private readonly companies: CompanyRepository,
    private readonly providers: FreeEmailProviders,
    private readonly store: CompanySuggestionStore,
    private readonly ids: IdGenerator,
  ) {}

  async execute(command: RefreshCompanySuggestionCommand): Promise<{ contactCount: number }> {
    const domain = 'contactId' in command ? await this.domainOf(command.contactId) : normalizeDomain(command.domain);
    if (domain === undefined) return { contactCount: 0 };
    const free = this.providers.has(domain);
    const owned = !free && (await this.companies.findByDomain(domain)).isSome();
    const withoutCompany = free || owned ? 0 : await this.contacts.countWithoutCompanyByDomain(domain);
    const contactCount = suggestedContactCount({ free, owned, withoutCompany });
    if (!('known' in command) || command.known !== contactCount) await this.store.record(domain, contactCount, this.ids.next());
    return { contactCount };
  }

  /** The domain of the contact's address now; none for a contact that is gone or has no address. */
  private async domainOf(contactId: string): Promise<string | undefined> {
    const contact = await loadContact(this.contacts, contactId);
    return contact.isOk() ? (contact.unwrap().emailDomain ?? undefined) : undefined;
  }
}
