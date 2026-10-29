import { problemCode } from './problem';

/**
 * The name the panel proposes for a suggested domain (ADR-0092 §3): its first label, with a capital first letter (`acme.cl` → «Acme», `soporte.acme.cl` → «Soporte»). It is
 * only a proposal: the administrator confirms or edits it, and the API keeps its own rules for names. A domain whose first label is empty proposes nothing.
 */
export function suggestedCompanyName(domain: string): string {
  const label = domain.trim().split('.')[0] ?? '';
  const [first = '', ...rest] = [...label];
  return first.toLocaleUpperCase() + rest.join('');
}

/** What the administrator confirmed: the name (as edited) and the domain. `companyId` is the company an earlier attempt already created, whose domain is still to add. */
export interface SuggestedCompany {
  readonly name: string;
  readonly domain: string;
  readonly companyId?: string;
}

/** A company created from a suggestion whose domain was then refused: its id, and the name it was created with (which no longer changes from the suggestion). */
export interface PendingCompany {
  readonly companyId: string;
  readonly name: string;
}

/** On a refusal of the domain after the company was created, `companyId` names that company, so that trying again adds the domain to it instead of creating another one. */
export type CreatedFromSuggestion = { readonly ok: true; readonly companyId: string } | { readonly ok: false; readonly code: string; readonly companyId?: string };

type Api = (url: string, options: { method: string; body: unknown }) => Promise<unknown>;

/**
 * Creating a company from a suggestion is the registry's two usual calls through the BFF (ADR-0092 §3): create the company, then add the domain to it, with their usual rules (a
 * unique name, a unique domain). The added domain is what links the contacts and their tickets (§1, §2). The two calls are not one transaction: when the domain is refused the
 * company stays created, and the answer names it so that the caller does not create it twice.
 */
export async function createCompanyFromSuggestion(api: Api, input: SuggestedCompany): Promise<CreatedFromSuggestion> {
  let companyId = input.companyId;
  if (companyId === undefined) {
    try {
      const created = (await api('/api/companies', { method: 'POST', body: { name: input.name } })) as { id?: unknown } | undefined;
      if (typeof created?.id !== 'string') return { ok: false, code: 'UNKNOWN' };
      companyId = created.id;
    } catch (error) {
      return { ok: false, code: problemCode(error) };
    }
  }
  try {
    await api(`/api/companies/${encodeURIComponent(companyId)}/domains`, { method: 'POST', body: { domain: input.domain } });
    return { ok: true, companyId };
  } catch (error) {
    return { ok: false, code: problemCode(error), companyId };
  }
}
