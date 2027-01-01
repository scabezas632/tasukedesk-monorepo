import type { DataRetention, DataRetentionPreview, PreviewDataRetentionRequest } from '@tasuke/sdk';

/** ADR-0191 §6: from a month to ten years, without «keep forever». Checked here so that the administrator hears it at once; the API still decides (422 INVALID_DATA_RETENTION). */
export const RETENTION_MONTHS = { min: 1, max: 120 } as const;

/** What is typed, as it is typed. */
export interface DataRetentionForm {
  readonly tickets: string;
  readonly audit: string;
  readonly products: ReadonlyArray<{ readonly productId: string; readonly months: string }>;
}

export function parseMonths(text: string): number | undefined {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return undefined;
  const months = Number(trimmed);
  return months >= RETENTION_MONTHS.min && months <= RETENTION_MONTHS.max ? months : undefined;
}

/** `known`: the products there are. The period of one that was deleted goes with the next save: the API refuses a product that does not exist. */
export const formOf = (retention: Pick<DataRetention, 'ticketMonths' | 'auditMonths' | 'products'>, known: readonly string[]): DataRetentionForm => ({
  tickets: String(retention.ticketMonths),
  audit: String(retention.auditMonths),
  products: retention.products.filter(({ productId }) => known.includes(productId)).map(({ productId, ticketMonths }) => ({ productId, months: String(ticketMonths) })),
});

/** The longest of the ones that are valid so far: the audit trail never lasts less than the tickets it tells about. */
export const longestTicketMonths = (form: DataRetentionForm): number => Math.max(0, ...[form.tickets, ...form.products.map(({ months }) => months)].map((text) => parseMonths(text) ?? 0));

/** What the audit trail has to become after a period of the tickets changed, or `undefined` when it already lasts enough. */
export function raisedAudit(form: DataRetentionForm): string | undefined {
  const [audit, longest] = [parseMonths(form.audit), longestTicketMonths(form)];
  return audit !== undefined && longest > audit ? String(longest) : undefined;
}

export function termsOf(form: DataRetentionForm): PreviewDataRetentionRequest | undefined {
  const [ticketMonths, auditMonths] = [parseMonths(form.tickets), parseMonths(form.audit)];
  const products = form.products.flatMap(({ productId, months }) => {
    const own = parseMonths(months);
    return own === undefined ? [] : [{ productId, ticketMonths: own }];
  });
  if (ticketMonths === undefined || auditMonths === undefined || products.length !== form.products.length || auditMonths < longestTicketMonths(form)) return undefined;
  return { ticketMonths, auditMonths, products };
}

/** Deleting cannot be undone, so the panel asks before the first save, before one that reaches tickets today and before any period gets shorter. */
export function asksToConfirm(current: DataRetention, next: PreviewDataRetentionRequest, preview: DataRetentionPreview): boolean {
  const monthsOf = (terms: PreviewDataRetentionRequest, productId: string): number => terms.products.find((product) => product.productId === productId)?.ticketMonths ?? terms.ticketMonths;
  const products = [...current.products, ...next.products].map(({ productId }) => productId);
  const shorter = next.ticketMonths < current.ticketMonths || next.auditMonths < current.auditMonths || products.some((productId) => monthsOf(next, productId) < monthsOf(current, productId));
  return current.configuredAt === null || preview.tickets > 0 || shorter;
}
