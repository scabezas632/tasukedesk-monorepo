/** ADR-0086 §3: server-side copy for the public survey page (Spanish default, English when requested). */
export type { CustomerLanguage as SatisfactionSurveyLocale } from '../../shared/kernel/reply-settings.js';
export { publicPageLocaleOf as pickSurveyLocale } from '../../shared/kernel/public-page-locale.js';
