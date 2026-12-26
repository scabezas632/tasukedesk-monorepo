/** ADR-0173 §2: of the customers whose widget shows a bulletin, those of every company or only those of some (none: a choice to finish, for nobody meanwhile). */
export type Audience = { readonly kind: 'ALL' } | { readonly kind: 'SOME'; readonly companyIds: readonly string[] };

export const MAX_AUDIENCE_COMPANIES = 500;

/** THE question of which customers a bulletin is for, asked after where it is seen. One without a company (`null`) sees only what is for every one. */
export const isFor = (audience: Audience, companyId: string | null): boolean => audience.kind === 'ALL' || (companyId !== null && audience.companyIds.includes(companyId));

/** The same companies, whatever their order. */
export function sameAudience(a: Audience, b: Audience): boolean {
  if (a.kind === 'ALL' || b.kind === 'ALL') return a.kind === b.kind;
  return a.companyIds.length === b.companyIds.length && a.companyIds.every((id) => isFor(b, id));
}

export const copyAudience = (a: Audience): Audience => (a.kind === 'ALL' ? { kind: 'ALL' } : { kind: 'SOME', companyIds: [...a.companyIds] });
