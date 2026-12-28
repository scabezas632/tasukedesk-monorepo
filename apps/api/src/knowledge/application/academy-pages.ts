import type { AcademyPortalOwner } from '../domain/academy-portal.js';
import type { AcademyPortalRepository } from '../domain/academy-portal.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { AcademyPortalDomain } from './academy-portal.js';
import type { AcademyPortalOwners } from './ports/academy-portal-owners.js';

/** The portal where the customers of a product read its academy: its own, or that of a group with it. */
export interface AcademyPortalInUse {
  readonly url: string;
  readonly ofGroup: boolean;
}

/** ADR-0170 §8, ADR-0176 §1: where the customers of a product read its academy, which is what a link in a reply opens. */
export class AcademyPages {
  constructor(
    private readonly deps: {
      readonly settings: Pick<KnowledgeSettingsRepository, 'of'>;
      readonly portals: Pick<AcademyPortalRepository, 'of'>;
      readonly owners: Pick<AcademyPortalOwners, 'groupsWith'>;
      readonly domains: readonly AcademyPortalDomain[];
    },
  ) {}

  /** The page that the product saved, or else its portal; `null` with neither. */
  async of(productId: string): Promise<string | null> {
    return (await this.deps.settings.of(productId)).values.academyUrl ?? (await this.portalOf(productId))?.url ?? null;
  }

  /** The portal that is on: its own, or else that of the first group with the product. */
  async portalOf(productId: string): Promise<AcademyPortalInUse | null> {
    const own = await this.urlOf({ productId });
    if (own !== null) return { url: own, ofGroup: false };
    const ofGroups = await Promise.all((await this.deps.owners.groupsWith(productId)).map((groupId) => this.urlOf({ groupId })));
    const url = ofGroups.find((each) => each !== null) ?? null;
    return url === null ? null : { url, ofGroup: true };
  }

  /** `null` too in a domain that the installation no longer has, where nothing answers. */
  private async urlOf(owner: AcademyPortalOwner): Promise<string | null> {
    const { on, domain } = (await this.deps.portals.of(owner)).values;
    return (on ? this.deps.domains.find(({ name }) => name === domain)?.url : undefined) ?? null;
  }
}
