import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import { certificateBrandOf } from '../domain/certificate-brand.js';
import type { CertificateBrand } from '../domain/certificate-brand.js';
import { designOf } from '../domain/certificate-design.js';
import type { CertificateDesign, CertificateSettings } from '../domain/certificate-design.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { KnowledgeAppearanceDirectory } from './ports/knowledge-appearance.directory.js';

/** ADR-0170 §7, §8: whether a certificate is given for something whose editor `asked` for it: the academy of its product needs a name too. */
export const givesCertificate = async (settings: Pick<KnowledgeSettingsRepository, 'academyNames'>, productId: string, asked: boolean): Promise<boolean> =>
  asked && (await settings.academyNames([productId])).has(productId);

/** How the certificates of a product look now, those already issued too (ADR-0170 §7). */
export interface CertificateLook {
  readonly design: CertificateDesign;
  readonly brand: CertificateBrand;
}
export const lookOf = (kept: CertificateSettings | null, appearance: PublicPageAppearance): CertificateLook => ({ design: designOf(kept, appearance.header), brand: certificateBrandOf(appearance) });

/** How the certificate of something looks; `null` when it gives none, and then nothing is read. */
export async function certificateLookOf(
  { settings, appearances }: { readonly settings: Pick<KnowledgeSettingsRepository, 'of'>; readonly appearances: KnowledgeAppearanceDirectory },
  productId: string,
  gives: boolean,
): Promise<CertificateLook | null> {
  if (!gives) return null;
  const [kept, appearance] = await Promise.all([settings.of(productId), appearances.appearanceOf(productId)]);
  return lookOf(kept.certificate, appearance);
}
