import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { ArticleNotAllowedError } from '../domain/article.errors.js';
import type { InvalidKnowledgeSettingsError } from '../domain/article.errors.js';
import { certificateBrandOf } from '../domain/certificate-brand.js';
import type { CertificateBrand } from '../domain/certificate-brand.js';
import { resolveCertificate } from '../domain/certificate-design.js';
import type { CertificateSettings } from '../domain/certificate-design.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { KnowledgeSettingsChanges, KnowledgeSettingsValues } from '../domain/knowledge-settings.js';
import type { AcademyPages, AcademyPortalInUse } from './academy-pages.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { CertificateAddress, CertificateLinks } from './ports/certificate-links.js';
import type { KnowledgeAppearanceDirectory } from './ports/knowledge-appearance.directory.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';

/** What a product decided of its academy, and what it needs to know to decide the rest. */
export interface KnowledgeSettingsView extends KnowledgeSettingsValues {
  /** The design of its certificates that is in force (ADR-0170 §7). */
  readonly certificate: CertificateSettings;
  /** What they take from the brand of the product, which is not decided here. */
  readonly certificateBrand: CertificateBrand;
  /** Where the public pages of its certificates answer, or would (ADR-0170 §8). */
  readonly certificateAddress: CertificateAddress;
  /** The portal that is on for its customers, its own or of a group (ADR-0176 §1): where a link in a reply leads while `academyUrl` is `null`. */
  readonly portal: AcademyPortalInUse | null;
}

/** ADR-0170 §9: what a product decided of its academy, for who administers it. */
export class GetKnowledgeSettings {
  constructor(
    private readonly deps: {
      readonly settings: KnowledgeSettingsRepository;
      readonly appearances: KnowledgeAppearanceDirectory;
      readonly policy: KnowledgeAccessPolicy;
      readonly links: Pick<CertificateLinks, 'address'>;
      readonly pages: Pick<AcademyPages, 'portalOf'>;
    },
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly productId: string }): Promise<Result<KnowledgeSettingsView, ArticleNotAllowedError>> {
    const productId = canonicalUuid(query.productId) ?? query.productId;
    if (!this.deps.policy.allows(query.actor, productId, 'ADMIN')) return Err(new ArticleNotAllowedError());
    const [settings, appearance, portal] = await Promise.all([this.deps.settings.of(productId), this.deps.appearances.appearanceOf(productId), this.deps.pages.portalOf(productId)]);
    return Ok({ ...settings.values, certificate: resolveCertificate(settings.certificate, appearance.header), certificateBrand: certificateBrandOf(appearance), certificateAddress: this.deps.links.address, portal });
  }
}

export interface ChangeKnowledgeSettingsCommand {
  readonly actor: ActorRef;
  readonly productId: string;
  readonly changes: KnowledgeSettingsChanges;
  readonly correlationId?: string | undefined;
}

/** ADR-0170 §4, §7, §8, §9, §10: who administers the product turns its suggestions, the public links of its certificates and what a company sees of its people on and off, names its academy, says where it is and how its certificates look. Left as they were, nothing is written. */
export class ChangeKnowledgeSettings {
  constructor(
    private readonly deps: {
      readonly settings: KnowledgeSettingsRepository;
      /** Whether the product exists in the organization: a role naming a product is not proof of it. */
      readonly products: KnowledgeProductDirectory;
      /** For the header the certificates have while nobody customised them. */
      readonly appearances: KnowledgeAppearanceDirectory;
      readonly policy: KnowledgeAccessPolicy;
      readonly contexts: DomainContextFactory;
    },
  ) {}

  async execute({ actor, productId: named, changes, correlationId }: ChangeKnowledgeSettingsCommand): Promise<Result<void, ArticleNotAllowedError | InvalidKnowledgeSettingsError | ConcurrencyError>> {
    const productId = canonicalUuid(named) ?? named;
    if (!this.deps.policy.allows(actor, productId, 'ADMIN') || (await this.deps.products.findMany([productId])).length === 0) return Err(new ArticleNotAllowedError());
    const settings = await this.deps.settings.of(productId);
    const publicHeader = changes.certificate === undefined ? undefined : (await this.deps.appearances.appearanceOf(productId)).header;
    const changed = settings.change(changes, this.deps.contexts.create({ actor, correlationId }), publicHeader);
    if (changed.isErr()) return changed;
    return settings.peekEvents().length === 0 ? Ok(undefined) : this.deps.settings.save(settings);
  }
}
