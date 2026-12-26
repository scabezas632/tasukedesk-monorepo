import { designOf } from '../domain/certificate-design.js';
import type { CertificateDesign } from '../domain/certificate-design.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { KnowledgeAppearanceDirectory } from './ports/knowledge-appearance.directory.js';

/** ADR-0170 §7, §8: whether a certificate is given for something whose editor `asked` for it: the academy of its product needs a name too. */
export const givesCertificate = async (settings: Pick<KnowledgeSettingsRepository, 'academyNames'>, productId: string, asked: boolean): Promise<boolean> =>
  asked && (await settings.academyNames([productId])).has(productId);

/** How the certificate of something looks (ADR-0170 §7); `null` when it gives none, and then nothing is read. */
export async function certificateDesignOf(
  { settings, appearances }: { readonly settings: Pick<KnowledgeSettingsRepository, 'of'>; readonly appearances: KnowledgeAppearanceDirectory },
  productId: string,
  gives: boolean,
): Promise<CertificateDesign | null> {
  if (!gives) return null;
  const [kept, { header }] = await Promise.all([settings.of(productId), appearances.appearanceOf(productId)]);
  return designOf(kept.certificate, header);
}
