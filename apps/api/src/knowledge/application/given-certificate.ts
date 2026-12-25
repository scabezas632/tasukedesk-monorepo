import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';

/** ADR-0170 §7, §8: whether a certificate is given for something whose editor `asked` for it: the academy of its product needs a name too. */
export const givesCertificate = async (settings: Pick<KnowledgeSettingsRepository, 'academyNames'>, productId: string, asked: boolean): Promise<boolean> =>
  asked && (await settings.academyNames([productId])).has(productId);
