import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../shared/kernel/public-page-appearance.js';
import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import { publicPageLocaleOf } from '../../shared/kernel/public-page-locale.js';
import type { CustomerLanguage } from '../../shared/kernel/reply-settings.js';
import type { CertificateRepository } from '../domain/certificate.repository.js';
import type { CertificateFacts, CertificateSnapshot } from '../domain/certificate.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { CertificateLinks } from './ports/certificate-links.js';
import type { KnowledgeAppearanceDirectory } from './ports/knowledge-appearance.directory.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';

/** A certificate as anybody with its link reads it. */
export interface PublicCertificate extends Pick<CertificateFacts, 'kind' | 'title' | 'academyName' | 'examNumber' | 'earnedOn'> {
  /** `null` once it is annulled: the page says so, and no longer whose it was. */
  readonly name: string | null;
  readonly annulledAt: Date | null;
  /** The address of the page. */
  readonly url: string;
}

export interface CertificatePageView {
  readonly locale: CustomerLanguage;
  /** `null` when no page answers there, which it does not explain. */
  readonly certificate: PublicCertificate | null;
  readonly appearance: PublicPageAppearance;
}

export interface GetCertificatePageQuery {
  /** What the link ends in; `undefined` when that is no code. */
  readonly code: string | undefined;
  readonly acceptLanguage: string | undefined;
}

/**
 * ADR-0170 §7: the page that shows a certificate to whoever has its link, and that proves it was given. It needs both keys, asked for every time: that of the product, «Certificados con enlace
 * público», and that of the person, «Hacer público mi certificado», which they can only turn off while the product is active. Nobody signs in to read it, so what does not answer never says why.
 */
export class GetCertificatePage {
  constructor(
    private readonly deps: {
      readonly certificates: Pick<CertificateRepository, 'findByCode'>;
      readonly settings: Pick<KnowledgeSettingsRepository, 'of'>;
      readonly products: KnowledgeProductDirectory;
      readonly appearances: KnowledgeAppearanceDirectory;
      readonly links: Pick<CertificateLinks, 'urlOf'>;
    },
  ) {}

  async execute({ code, acceptLanguage }: GetCertificatePageQuery): Promise<CertificatePageView> {
    const locale = publicPageLocaleOf(acceptLanguage);
    const found = code === undefined ? undefined : await this.publicOne(code);
    if (code === undefined || found === undefined) return { locale, certificate: null, appearance: DEFAULT_PUBLIC_PAGE_APPEARANCE };
    const { kind, title, academyName, examNumber, earnedOn, name, annulment, productId } = found;
    return {
      locale,
      certificate: { kind, title, academyName, examNumber, earnedOn, name: annulment === null ? name : null, annulledAt: annulment?.at ?? null, url: this.deps.links.urlOf(code) },
      appearance: await this.deps.appearances.appearanceOf(productId),
    };
  }

  private async publicOne(code: string): Promise<CertificateSnapshot | undefined> {
    const found = await this.deps.certificates.findByCode(code);
    if (found.isNone()) return undefined;
    const certificate = found.unwrap().toSnapshot();
    if (certificate.link?.shared !== true) return undefined;
    const [{ values }, [product]] = await Promise.all([this.deps.settings.of(certificate.productId), this.deps.products.findMany([certificate.productId])]);
    return values.sharesCertificates && product?.active === true ? certificate : undefined;
  }
}
