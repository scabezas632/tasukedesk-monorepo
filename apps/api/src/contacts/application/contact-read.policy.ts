import { type ActorRef, hasAtLeast, isPrivacyOfficer } from '../../shared/kernel/actor-ref.js';
import { FROZEN_PERSON } from '../../shared/kernel/frozen-data.js';
import type { FrozenMark } from '../../shared/kernel/frozen-data.js';
import { searchTokens } from './contact-search.js';
import type { ContactRow } from './ports/contact.reader.js';

/** What an agent may read of the contacts (ADR-0057 §2-§3): the products whose contacts it sees, and those where it is help desk (it reads and compares the address there). */
export interface ContactReadScope {
  readonly productIds: readonly string[];
  readonly helpDeskProductIds: readonly string[];
  /** ADR-0191 §5: whether it reads the data that are frozen: only the privacy officer, of the contacts they see anyway. */
  readonly readsFrozen: boolean;
}

/**
 * A contact as an agent receives it. `email` is ABSENT, never empty, for whoever may not read it: the address does not travel (ADR-0057 §3). With its data frozen it says so,
 * and nothing of whose they are to whoever is not shown them.
 */
export interface ContactView extends FrozenMark {
  readonly id: string;
  readonly displayName: string;
  readonly companyId: string | null;
  readonly email?: string;
}

/** What a text search compares (ADR-0057 §3). `emailPrefix` is only ever there for a scope with a help desk product, and always with the products it may be compared in. */
export interface ContactSearch {
  readonly nameTerms: readonly string[];
  /** The beginning of a company's name. */
  readonly companyText?: string;
  readonly emailPrefix?: string;
  /**
   * The ONLY products whose contacts an address is compared with: those where the agent is help desk. An agent who is help desk in A and specialist in B therefore cannot
   * confirm an address that only B (or no product of theirs) knows: the answer is the same as for an address nobody has.
   */
  readonly emailProductIds?: readonly string[];
}

/** The most words of a name a search compares: a longer text narrows nothing more and only costs. */
const MAX_NAME_TERMS = 5;

/**
 * Pure (ADR-0057 §5, golden rule 9): who reads a contact, with or without its address, and what a search may compare. Roles and team memberships come from Tasuke (the
 * `ActorRef`), never from a token; which team is a product's help desk comes from the products context (ADR-0025), asked by the use case and handed in here.
 *
 * - An agent sees the contacts KNOWN (ADR-0032) in a product where it holds a role. The tenant admin mark adds nothing: without memberships it sees no contact (ADR-0017).
 * - Being help desk is a membership of the product's help desk TEAM, never a role: a SUPERVISOR or a PRODUCT_ADMIN outside that team reads the contact without its address.
 * - The address is projected only when the contact is known in a product where the agent is help desk, and compared only within those products. A specialist's text with
 *   the shape of an address compares nothing at all, so the search never confirms whether an address belongs to a customer (it is no oracle).
 */
export class ContactReadPolicy {
  /** The products the agent holds a role in, once each: whose help desk the use case asks for. Nobody else reads contacts. */
  productsOf(actor: ActorRef): readonly string[] {
    return actor.type === 'AGENT' ? [...new Set(actor.memberships.map((m) => m.productId))] : [];
  }

  /** `helpDeskTeams`: the help desk team of each product, by product id. */
  scopeOf(actor: ActorRef, helpDeskTeams: ReadonlyMap<string, string>): ContactReadScope {
    if (actor.type !== 'AGENT') return { productIds: [], helpDeskProductIds: [], readsFrozen: false };
    const productIds = this.productsOf(actor);
    // ADR-0121 §4: being help desk takes at least AGENT, so a VIEWER a membership was left to (the downgrade cleanup is asynchronous) never reads the address.
    const working = new Set(actor.memberships.filter((m) => hasAtLeast(m.role, 'AGENT')).map((m) => m.productId));
    const helpDeskProductIds = productIds.filter((productId) => {
      const team = helpDeskTeams.get(productId);
      return team !== undefined && working.has(productId) && actor.teamIds.includes(team);
    });
    return { productIds, helpDeskProductIds, readsFrozen: isPrivacyOfficer(actor) };
  }

  canSee(scope: ContactReadScope, row: Pick<ContactRow, 'knownInProductIds'>): boolean {
    return row.knownInProductIds.some((productId) => scope.productIds.includes(productId));
  }

  /** ADR-0191 §5: whether who somebody is has to be withheld from this scope. */
  isWithheld(scope: ContactReadScope, row: Pick<ContactRow, 'frozenAt'>): boolean {
    return row.frozenAt !== undefined && !scope.readsFrozen;
  }

  project(scope: ContactReadScope, row: ContactRow): ContactView {
    const frozen = row.frozenAt === undefined ? {} : { frozenAt: row.frozenAt };
    if (this.isWithheld(scope, row)) return { id: row.id, displayName: FROZEN_PERSON.displayName, companyId: null, ...frozen, contentWithheld: true };
    const view = { id: row.id, displayName: row.displayName, companyId: row.companyId, ...frozen };
    const readsAddress = row.knownInProductIds.some((productId) => scope.helpDeskProductIds.includes(productId));
    return readsAddress ? { ...view, email: row.email } : view;
  }

  /** What `text` is compared with, or `undefined` when nothing may be compared (a specialist's address): the answer is then an empty page, whatever is stored. */
  searchOf(scope: ContactReadScope, text: string): ContactSearch | undefined {
    const trimmed = text.trim();
    const helpDesk = scope.helpDeskProductIds.length > 0;
    const email = { emailPrefix: trimmed.toLowerCase(), emailProductIds: [...scope.helpDeskProductIds] };
    if (trimmed.includes('@')) return helpDesk ? { nameTerms: [], ...email } : undefined;
    return {
      nameTerms: searchTokens(trimmed).slice(0, MAX_NAME_TERMS),
      ...(trimmed === '' ? {} : { companyText: trimmed }),
      ...(helpDesk && trimmed !== '' ? email : {}),
    };
  }
}
