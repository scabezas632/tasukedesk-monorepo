import type { ContactView } from './contact-read.policy.js';
import type { CompanyReader } from './ports/company.reader.js';

/** A contact as the directory answers it (ADR-0057): the policy's projection and the name of its company, which is not personal data (ADR-0036). */
export type ContactEntry = ContactView & { readonly companyName: string | null };

/** Names the company of each view with ONE read of the registry, whatever the size of the page. A company the registry does not have reads as `null`. */
export async function withCompanyNames(views: readonly ContactView[], companies: CompanyReader): Promise<ContactEntry[]> {
  const ids = [...new Set(views.flatMap((view) => (view.companyId === null ? [] : [view.companyId])))];
  const names = ids.length === 0 ? new Map<string, string>() : await companies.namesOf(ids);
  return views.map((view) => ({ ...view, companyName: view.companyId === null ? null : (names.get(view.companyId) ?? null) }));
}
