/**
 * How long a free text is for a person (product decision, 2026-10-09): its CHARACTERS, the Unicode code points, the unit Zod 4 `.max()` counts on the wire, so the API schema and
 * the domain agree at every limit. Callers measure the form they keep: trimmed and in NFC, so an accent typed as two code points counts once. A character outside the BMP counts
 * once too, although JavaScript's `length` (UTF-16 code units) would count it twice.
 */
export const characterCount = (text: string): number => [...text].length;
