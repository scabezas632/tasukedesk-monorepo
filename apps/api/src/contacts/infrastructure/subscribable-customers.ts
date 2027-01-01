import type { ExistingCustomers, SubscribableCustomers, SubscribableName } from '../../notifications/application/ports/subscribable-customers.js';
import type { SubscriptionTargetRef } from '../../notifications/domain/customer-subscription.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import { None } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import type { CompanyAdministrationPolicy } from '../application/company-administration.policy.js';
import { contactReadScopeOf } from '../application/contact-read-scope.js';
import type { ContactReadPolicy } from '../application/contact-read.policy.js';
import type { CompanyReader } from '../application/ports/company.reader.js';
import type { ContactReader } from '../application/ports/contact.reader.js';
import type { HelpDeskDirectory } from '../application/ports/help-desk.directory.js';

/**
 * ADR-0140 §1: what notifications asks of contacts to let an agent follow something: whether they read it, and its name. It reuses the policies that decide the panel's
 * directory, never its own: a contact is read where `ContactReadPolicy` lets the agent see it (ADR-0057 §2) and say who it is (ADR-0191 §5), a company where `CompanyAdministrationPolicy.checkRead` does
 * (ADR-0038, ADR-0121 §2). Only names leave: never an address (golden rule 7).
 */
export class ContactsSubscribableCustomers implements SubscribableCustomers, ExistingCustomers {
  constructor(
    private readonly deps: {
      readonly contacts: ContactReader;
      readonly companies: CompanyReader;
      readonly helpDesks: HelpDeskDirectory;
      readonly contactPolicy: ContactReadPolicy;
      readonly companyPolicy: CompanyAdministrationPolicy;
    },
  ) {}

  async canRead(actor: ActorRef, target: SubscriptionTargetRef): Promise<boolean> {
    return (await this.namesOf(actor, [target])).length > 0;
  }

  /** ADR-0115 §3: whether each target still exists, for the system that drops what follows a gone one. No read policy: it tells existence, never a name. */
  async existingOf(targets: readonly SubscriptionTargetRef[]): Promise<readonly SubscriptionTargetRef[]> {
    const { contacts, companies } = this.deps;
    const found = await Promise.all(
      targets.map(async (t) => {
        const id = canonicalUuid(t.targetId);
        if (id === undefined) return false;
        return t.target === 'CONTACT' ? (await contacts.findById(id)).isSome() : (await companies.findById(id)).isSome();
      }),
    );
    return targets.filter((_, i) => found[i]);
  }

  async namesOf(actor: ActorRef, targets: readonly SubscriptionTargetRef[]): Promise<readonly SubscribableName[]> {
    if (actor.type !== 'AGENT' || targets.length === 0) return [];
    const { contacts, companies, contactPolicy, companyPolicy } = this.deps;
    const readsCompanies = companyPolicy.checkRead(actor).isOk();
    const scope = await contactReadScopeOf(actor, contactPolicy, this.deps.helpDesks);
    const readable = new Map<string, SubscribableName>();

    // Contacts first: each one the agent sees, with the id of its company, whose name is read together with the companies themselves.
    const contactRows = await Promise.all(
      targets.filter((t) => t.target === 'CONTACT').map(async (t) => {
        const id = canonicalUuid(t.targetId);
        const found = id === undefined ? None : await contacts.findById(id);
        return found.isSome() && contactPolicy.canSee(scope, found.unwrap()) && !contactPolicy.isWithheld(scope, found.unwrap()) ? { ref: t, row: found.unwrap() } : undefined;
      }),
    );
    const seenContacts = contactRows.filter((c) => c !== undefined);
    const companyIds = [
      ...new Set([
        ...targets.filter((t) => t.target === 'COMPANY').flatMap((t) => canonicalUuid(t.targetId) ?? []),
        ...(readsCompanies ? seenContacts.flatMap(({ row }) => row.companyId ?? []) : []),
      ]),
    ];
    const companyNames = readsCompanies ? await companies.namesOf(companyIds) : new Map<string, string>();

    for (const { ref, row } of seenContacts) {
      readable.set(`CONTACT/${ref.targetId}`, { target: 'CONTACT', targetId: ref.targetId, name: row.displayName, companyName: row.companyId === null ? null : (companyNames.get(row.companyId) ?? null) });
    }
    for (const t of targets) {
      const id = canonicalUuid(t.targetId);
      const name = t.target === 'COMPANY' && id !== undefined ? companyNames.get(id) : undefined;
      if (name !== undefined) readable.set(`COMPANY/${t.targetId}`, { target: 'COMPANY', targetId: t.targetId, name, companyName: null });
    }
    // In the order asked.
    return targets.flatMap((t) => readable.get(`${t.target}/${t.targetId}`) ?? []);
  }
}
