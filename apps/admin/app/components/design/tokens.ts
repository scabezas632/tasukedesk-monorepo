/**
 * The token scales of the catalog. The names are read from the stylesheet that is loaded (never typed here), so a token added to assets/css/tokens.css shows up by itself; what this file decides is
 * only which scale a name belongs to, by its prefix. A name with no scale is drawn under "other" and fails tokens.spec.ts, so that a new family is placed on purpose.
 */
export type TokenScale = 'color' | 'triage' | 'type' | 'space' | 'shape' | 'layout' | 'other';

export const SCALES: readonly Exclude<TokenScale, 'other'>[] = ['color', 'triage', 'type', 'space', 'shape', 'layout'];

const RULES: ReadonlyArray<readonly [RegExp, Exclude<TokenScale, 'other'>]> = [
  [/^--(color|note|hatch|blocked|brand|paper)(-|$)/, 'color'],
  [/^--(triage|tape|seal)-/, 'triage'],
  [/^--(font|text|leading)(-|$)/, 'type'],
  [/^--space-/, 'space'],
  [/^--(radius|shadow|focus|chevron)(-|$)/, 'shape'],
  [/^--(rail|detail|band|row|tap|control|ease|motion)(-|$)/, 'layout'],
];

export function scaleOf(name: string): TokenScale {
  return RULES.find(([pattern]) => pattern.test(name))?.[1] ?? 'other';
}

/** The custom properties a `:root` rule declares, in the order of the stylesheets. */
export function rootTokenNames(sheets: StyleSheetList): string[] {
  const names = new Set<string>();
  for (const sheet of Array.from(sheets)) {
    let rules: CSSRuleList;
    try {
      rules = sheet.cssRules;
    } catch {
      continue; // a stylesheet of another origin cannot be read
    }
    for (const rule of Array.from(rules)) {
      if (!(rule instanceof CSSStyleRule) || rule.selectorText !== ':root') continue;
      for (const property of Array.from(rule.style)) if (property.startsWith('--')) names.add(property);
    }
  }
  return [...names];
}

/** The names a tokens.css text declares (used by the spec that keeps the scales complete). */
export const declaredTokenNames = (css: string): string[] => [...css.matchAll(/^\s*(--[\w-]+)\s*:/gm)].map((match) => match[1]!);
