/**
 * F81: whether a value is still the placeholder of a copied env template (`<generated secret>`): it starts with `<` and ends with `>`, once trimmed. A secret-bearing
 * variable holding one fails the boot naming the variable (never the value), instead of failing later as a generic refusal at sign-in.
 */
export function isTemplatePlaceholder(value: string): boolean {
  const trimmed = value.trim();
  return trimmed.length >= 2 && trimmed.startsWith('<') && trimmed.endsWith('>');
}
