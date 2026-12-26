/**
 * The storage key of something kept for the key the widget was mounted with (ADR-0117 §3). A group's key may be the same text as a product's: it is kept apart with
 * `group:`, as the kept appearance is. No key (nothing yet, or both keys, a configuration error) keeps nothing.
 */
export function keptKey(prefix: string, productKey: string | undefined, groupKey: string | undefined): string | undefined {
  const product = productKey?.trim();
  const group = groupKey?.trim();
  if (product && group) return undefined;
  if (product) return `${prefix}${product}`;
  if (group) return `${prefix}group:${group}`;
  return undefined;
}
