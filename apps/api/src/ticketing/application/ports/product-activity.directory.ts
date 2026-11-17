/**
 * ADR-0115 §4: whether a product was deactivated by its organization. The products context implements it; this one never imports its domain. Unlike
 * `ProductIntakeDirectory`, which answers `None` for every product that takes no tickets, it tells an inactive product apart from one that is only not
 * ready (no level-1 team, no statuses): e-mail to an inactive one goes to triage without joining its tickets. `false` for a product that does not exist.
 */
export interface ProductActivityDirectory {
  isInactive(productId: string): Promise<boolean>;
}
