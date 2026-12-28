import type { AcademyPortalOwner } from '../domain/academy-portal.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';

/** What heads a portal: its own name, which only that of a group has, or «Nombre de la academia» of the product; `null` while it has none, and then it is the name of its owner. */
export async function academyPortalTitleOf(settings: Pick<KnowledgeSettingsRepository, 'of'>, { productId }: AcademyPortalOwner, name: string | null): Promise<string | null> {
  return name ?? (productId === undefined ? null : (await settings.of(productId)).values.academyName);
}
