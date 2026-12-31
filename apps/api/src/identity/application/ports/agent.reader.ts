import type { KnowledgeMembership, ProductMembership } from '../../../shared/kernel/actor-ref.js';
import type { Option } from '../../../shared/kernel/result.js';
import type { AgentAvatar } from '../../domain/agent-avatar.js';

/**
 * What a tenant admin (or a PRODUCT_ADMIN, for the agents of their product and cut to it: ADR-0036) reads of an agent: who they are, whether they are active, the tenant admin mark, their role in each product and WHICH providers they are
 * linked at. Not the e-mail (personal data of the agent, kept only to map Slack users: ADR-0017) and not the subject at a provider (opaque and possibly personal:
 * `LinkedIdentity`), which the store does not even read.
 */
export interface AgentRow {
  readonly id: string;
  readonly displayName: string;
  readonly active: boolean;
  readonly tenantAdmin: boolean;
  /** ADR-0173 §9: the role Publicador of Shirase. */
  readonly bulletinPublisher: boolean;
  /** ADR-0191 §2: the permission «Responsable de privacidad». */
  readonly privacyOfficer: boolean;
  readonly memberships: readonly ProductMembership[];
  /** ADR-0170 §9: their role in Dojo in each product. */
  readonly knowledgeMemberships: readonly KnowledgeMembership[];
  readonly identities: ReadonlyArray<{ readonly provider: string }>;
  /** ADR-0102 §8: the image the agent holds, as the agent stores it (version and storage id); `null` for the initials. The URLs carry the version only. */
  readonly avatar: AgentAvatar | null;
}

/**
 * What the administration reads of an agent (`GetAgent`, `ListAgents`): its row and, while one is live, when its invitation expires (ADR-0069 §11). Never the link value or
 * its digest: those are not read.
 */
export interface AdministeredAgentRow extends AgentRow {
  readonly invitation: { readonly expiresAt: Date } | null;
}

/** Adds the live invitation of each row, as `AgentInvitationStore.expiriesOf` answered it. */
export const withInvitations = (rows: readonly AgentRow[], expiries: ReadonlyMap<string, Date>): AdministeredAgentRow[] =>
  rows.map((row) => {
    const expiresAt = expiries.get(row.id);
    return { ...row, invitation: expiresAt === undefined ? null : { expiresAt } };
  });

/** ADR-0170 §9: where a role is held: Desk, or Dojo (the `knowledge` context), where the PRODUCT_ADMIN of Desk counts too. */
export type ProductApplication = 'DESK' | 'KNOWLEDGE';

/** ADR-0173 §9: and Shirase (`BULLETINS`), whose role is of the organization: its people hold the role Publicador or administer it, in no product. */
export type RoleApplication = ProductApplication | 'BULLETINS';

export interface AgentListCriteria {
  /** Only the agents that hold a role in this product, in `application`. */
  readonly productId?: string;
  /** The application the role in `productId` is held in: DESK when it is not given. Without a product it narrows nothing. */
  readonly application?: ProductApplication;
  /**
   * The search's filter by role, each part on its own: a role in this application, in any product; a role in this product, in any application; both, the two together. `BULLETINS` takes no product (with one it matches nobody), and the listing filters by it too.
   */
  readonly holding?: { readonly application?: RoleApplication; readonly productId?: string };
  /** Only the ones responsible for privacy (ADR-0191 §2). Whoever administers the organization is not one of them for doing so. */
  readonly privacyOfficer?: true;
  /** Only the agents whose name has a word beginning with each of these (`nameWords`), ignoring case and accents. An empty list matches nobody. */
  readonly words?: readonly string[];
  /** Where the previous page ended: the id of its last row; the first page has none. */
  readonly after?: string;
  /** The most rows to answer, newest first. */
  readonly limit: number;
}

/**
 * The read side of the agents (docs/04 "Administración"): a listing is a read with its own filter and projection, never a load of every aggregate. The order is
 * the id of the agent, newest first (UUIDv7 is the order of creation, which no write changes), so a page is the same page whatever happens to the agents meanwhile.
 */
export interface AgentReader {
  /** At most `limit` rows, with ids older than `after` when it is given. An id that is not an id answers nothing. */
  page(criteria: AgentListCriteria): Promise<readonly AgentRow[]>;
  /** `None` for an agent that does not exist and for a value that is not an id (the use case asks with the canonical id, but a reader must not throw on text). */
  findById(id: string): Promise<Option<AgentRow>>;
}
