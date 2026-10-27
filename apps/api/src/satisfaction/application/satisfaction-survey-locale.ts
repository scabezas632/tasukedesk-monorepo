/** ADR-0086 §3: server-side copy for the public survey page (Spanish default, English when requested). */
export type SatisfactionSurveyLocale = 'es' | 'en';

export function pickSurveyLocale(acceptLanguage: string | undefined): SatisfactionSurveyLocale {
  if (acceptLanguage === undefined) return 'es';
  const first = acceptLanguage.split(',')[0]?.trim().toLowerCase() ?? '';
  if (first.startsWith('en')) return 'en';
  return 'es';
}
