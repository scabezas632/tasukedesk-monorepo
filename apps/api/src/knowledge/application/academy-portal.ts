import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { ProductAdministrationNotAllowedError } from '../../shared/kernel/product-access.errors.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { WidgetTheme } from '../../shared/kernel/widget-appearance.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { AcademyPortalNotFoundError } from '../domain/academy-portal.errors.js';
import type { AcademyPortalDomainTakenError, AcademyPortalNotReadyError, InvalidAcademyPortalError } from '../domain/academy-portal.errors.js';
import type { AcademyPortalChanges, AcademyPortalOwner, AcademyPortalValues } from '../domain/academy-portal.js';
import type { AcademyPortalRepository } from '../domain/academy-portal.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import { academyPortalTitleOf } from './academy-portal-title.js';
import type { AcademyPortalPolicy } from './academy-portal.policy.js';
import type { AcademyPortalLooks } from './ports/academy-portal-looks.js';
import type { AcademyPortalOwnerFacts, AcademyPortalOwners } from './ports/academy-portal-owners.js';

/** A domain that the installation has for the portals (ADR-0176 §2). */
export interface AcademyPortalDomain {
  readonly name: string;
  readonly url: string;
}

/** Where the product hands its customer back, in the domain of a portal (ADR-0176 §4). */
export const PORTAL_RETURN_PATH = '/sign-in/return';

/** What somebody decided of a portal, and what they need to know to decide the rest. */
export interface AcademyPortalView extends AcademyPortalValues {
  /** What heads it: the name of the academy, or that of its product or group while it has none. */
  readonly title: string;
  /** Where it is, or would be once it is on; `null` without a domain, or with one that the installation no longer has. */
  readonly url: string | null;
  readonly identified: boolean;
  /** ADR-0183: what its header is without a colour of its own, in the theme that is seen first. */
  readonly inheritedHeaderColor: string;
  /** `taken`: another portal is on there. */
  /** `returnUrl`: where the page of the product would hand the customer back there (§4), for who writes that page. */
  readonly domains: readonly (AcademyPortalDomain & { readonly returnUrl: string; readonly taken: boolean })[];
}

interface Deps {
  readonly portals: AcademyPortalRepository;
  readonly owners: Pick<AcademyPortalOwners, 'find'>;
  readonly policy: AcademyPortalPolicy;
  readonly domains: readonly AcademyPortalDomain[];
}

export const canonicalOwner = (owner: AcademyPortalOwner): AcademyPortalOwner =>
  owner.productId === undefined ? { groupId: canonicalUuid(owner.groupId) ?? owner.groupId } : { productId: canonicalUuid(owner.productId) ?? owner.productId };

/** The policy answers first, so «it does not exist» tells nothing to who may not know. */
export async function ownerFor({ owners, policy }: Pick<Deps, 'owners' | 'policy'>, actor: ActorRef, owner: AcademyPortalOwner): Promise<Result<AcademyPortalOwnerFacts, ProductAdministrationNotAllowedError | AcademyPortalNotFoundError>> {
  const allowed = policy.check(actor, owner);
  if (allowed.isErr()) return Err(allowed.unwrapErr());
  const found = await owners.find(owner);
  return found.isNone() ? Err(new AcademyPortalNotFoundError()) : Ok(found.unwrap());
}

/** ADR-0176 §3: the portal of a product or of a group as it is now, for who administers it. */
export class GetAcademyPortal {
  constructor(private readonly deps: Deps & { readonly settings: Pick<KnowledgeSettingsRepository, 'of'>; readonly looks: AcademyPortalLooks }) {}

  async execute({ actor, owner: named }: { readonly actor: ActorRef; readonly owner: AcademyPortalOwner }): Promise<Result<AcademyPortalView, ProductAdministrationNotAllowedError | AcademyPortalNotFoundError>> {
    const owner = canonicalOwner(named);
    const facts = await ownerFor(this.deps, actor, owner);
    if (facts.isErr()) return Err(facts.unwrapErr());
    const [portal, taken, { theme, colors }] = await Promise.all([this.deps.portals.of(owner), this.deps.portals.takenDomains(), this.deps.looks.lookOf(owner)]);
    const { name, identified } = facts.unwrap();
    const { values } = portal;
    return Ok({
      ...values,
      title: (await academyPortalTitleOf(this.deps.settings, owner, values.name)) ?? name,
      url: this.deps.domains.find((domain) => domain.name === values.domain)?.url ?? null,
      identified,
      inheritedHeaderColor: (theme === WidgetTheme.DARK ? colors.dark : colors.light).headerBackground,
      domains: this.deps.domains.map((domain) => ({ ...domain, returnUrl: `${domain.url}${PORTAL_RETURN_PATH}`, taken: (taken.get(domain.name) ?? portal.id) !== portal.id })),
    });
  }
}

export interface ChangeAcademyPortalCommand {
  readonly actor: ActorRef;
  readonly owner: AcademyPortalOwner;
  readonly changes: AcademyPortalChanges;
  readonly correlationId?: string | undefined;
}

/** ADR-0176 §1-§3: who administers the identity of the customers sets their portal up, and turns it on and off. Left as it was, nothing is written. */
export class ChangeAcademyPortal {
  constructor(private readonly deps: Deps & { readonly contexts: DomainContextFactory }) {}

  async execute({
    actor,
    owner: named,
    changes,
    correlationId,
  }: ChangeAcademyPortalCommand): Promise<
    Result<void, ProductAdministrationNotAllowedError | AcademyPortalNotFoundError | InvalidAcademyPortalError | AcademyPortalNotReadyError | AcademyPortalDomainTakenError | ConcurrencyError>
  > {
    const owner = canonicalOwner(named);
    const facts = await ownerFor(this.deps, actor, owner);
    if (facts.isErr()) return Err(facts.unwrapErr());
    const portal = await this.deps.portals.of(owner);
    const changed = portal.change(changes, this.deps.contexts.create({ actor, correlationId }), { domains: this.deps.domains.map(({ name }) => name), identified: facts.unwrap().identified });
    if (changed.isErr()) return changed;
    return portal.peekEvents().length === 0 ? Ok(undefined) : this.deps.portals.save(portal);
  }
}
