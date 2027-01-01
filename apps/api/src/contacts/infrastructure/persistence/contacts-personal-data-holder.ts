import type { ErasureTarget, PersonalDataHolder } from '../../../privacy/application/ports/personal-data-holder.js';
import type { TenantScopedCollection } from '../../../shared/infrastructure/persistence/tenant-scoped-collection.js';
import { fromBinary, toBinary } from '../../../shared/infrastructure/persistence/uuid-binary.js';
import { emailDomainOf, normalizeEmail } from '../../domain/email.js';
import type { ContactDoc } from './contact.schema.js';
import type { PortalReturnDoc, PortalSessionDoc } from './portal-session.schema.js';

export interface ContactsPersonalDataDeps {
  readonly contacts: TenantScopedCollection<ContactDoc>;
  readonly sessions: TenantScopedCollection<PortalSessionDoc>;
  readonly returns: TenantScopedCollection<PortalReturnDoc>;
  /** `RefreshCompanySuggestion`: a domain may be a person's own. */
  readonly suggestions: { execute(command: { readonly domain: string }): Promise<unknown> };
}

/**
 * Implements the privacy port `PersonalDataHolder` for the contacts (ADR-0191 §4): the contact, with its identities at the products and the incidents it said it suffered, its
 * sessions in a portal, and the return from a sign-in that nobody used yet. The token of that return stays used.
 */
export class ContactsPersonalDataHolder implements PersonalDataHolder {
  readonly context = 'contacts';

  constructor(private readonly deps: ContactsPersonalDataDeps) {}

  async erase(target: ErasureTarget): Promise<void> {
    const { contacts, sessions, returns, suggestions } = this.deps;
    const { idleBefore } = target;
    const { contactIds, addresses } = await this.withoutWhoCameBack(target);
    const ids = { $in: contactIds.map(toBinary) };
    await returns.updateMany({ _id: { $in: await this.returnsOf(addresses) } }, { $set: { taken: true }, $unset: { customer: 1 } }); // before the contact: it would open it again
    await contacts.deleteMany({ _id: ids, ...(idleBefore === undefined ? {} : { lastActivityAt: { $lt: idleBefore }, frozenAt: null }) });
    await sessions.deleteMany({ contactId: ids });
    const domains = new Set(addresses.map(emailDomainOf).filter((domain) => domain !== undefined));
    for (const domain of domains) await suggestions.execute({ domain });
  }

  async remaining({ contactIds, addresses }: ErasureTarget): Promise<number> {
    const ids = { $in: contactIds.map(toBinary) };
    const [contacts, sessions, returns] = await Promise.all([this.deps.contacts.countDocuments({ _id: ids }), this.deps.sessions.countDocuments({ contactId: ids }), this.returnsOf(addresses)]);
    return contacts + sessions + returns.length;
  }

  /** When nobody asked for it (ADR-0191 §6), who was here since then, or had their data frozen (§5), keeps their session and their return too. */
  private async withoutWhoCameBack({ contactIds, addresses, idleBefore }: ErasureTarget): Promise<Pick<ErasureTarget, 'contactIds' | 'addresses'>> {
    if (idleBefore === undefined) return { contactIds, addresses };
    const back = await this.deps.contacts.find({ _id: { $in: contactIds.map(toBinary) }, $or: [{ lastActivityAt: { $gte: idleBefore } }, { frozenAt: { $type: 'date' } }] }, { projection: { 'pii.email': 1 } });
    const [ids, emails] = [new Set(back.map(({ _id }) => fromBinary(_id))), new Set(back.map(({ pii }) => pii.email))];
    return { contactIds: contactIds.filter((id) => !ids.has(id)), addresses: addresses.filter((address) => !emails.has(address)) };
  }

  /** The returns nobody used yet, which live for minutes, so there are few. Their address is as the product wrote it. */
  private async returnsOf(addresses: readonly string[]): Promise<readonly string[]> {
    const waiting = await this.deps.returns.find({ customer: { $exists: true } }, { projection: { customer: 1 } });
    const theirs = new Set(addresses);
    return waiting.filter(({ customer }) => customer !== undefined && theirs.has(normalizeEmail(customer.email) ?? '')).map(({ _id }) => _id);
  }
}
