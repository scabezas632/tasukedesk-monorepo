/** The body of a customer's e-mail split where its quoted history starts (ADR-0048 §6): the panel folds the quote; the body keeps everything. */
export function splitQuote(body: string, quoteStart: number | null | undefined): { readonly visible: string; readonly quoted: string } {
  if (quoteStart === null || quoteStart === undefined || quoteStart <= 0 || quoteStart >= body.length) return { visible: body, quoted: '' };
  return { visible: body.slice(0, quoteStart).trimEnd(), quoted: body.slice(quoteStart) };
}
