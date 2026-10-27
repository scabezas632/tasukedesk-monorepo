/** Maps an HTML form comment field to domain input (`null` means no comment, not an empty string). */
export function surveyCommentOf(raw: string | undefined): string | null {
  if (raw === undefined) return null;
  const trimmed = raw.trim();
  return trimmed === '' ? null : trimmed;
}
