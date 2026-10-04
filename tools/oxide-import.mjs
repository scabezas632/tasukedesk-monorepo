// Import detection for the oxide.ts boundary (ADR-0014). Covers static and dynamic import, re-exports,
// require(), any quote style (including template literals) and subpaths such as 'oxide.ts/core'.
// It is textual on purpose, so it also flags an import that sits inside a comment (conservative).
const IMPORT_OXIDE = /\b(?:from|import|require)\s*\(?\s*['"`]oxide\.ts(?:['"`/])/;

/** True when the source text imports `oxide.ts` (or one of its subpaths). */
export function importsOxide(source) {
  return IMPORT_OXIDE.test(source);
}
