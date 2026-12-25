import type { Academy, AcademySection, OfferedArticle } from '@tasuke/sdk';
import type { Locale } from '../i18n/messages.js';
import type { WidgetApi } from './widget-api.js';

// What only `<tasuke-academy>` asks for (ADR-0170 §8), apart from `WidgetApi` so that the widget's file does not carry it.

/** The academy of the customer's product or group: its name and, by section, the first articles of each. */
export const readAcademy = (api: WidgetApi): Promise<Academy> => api.request((client) => client.customerAcademyHome());

/** All the articles of a section, by topic. */
export const readSection = (api: WidgetApi, sectionId: string): Promise<AcademySection> => api.request((client) => client.customerAcademySection(sectionId));

/** The articles that have the words, the best first. The words go in the body: the API neither keeps nor logs them. */
export const searchArticles = async (api: WidgetApi, words: string, language: Locale): Promise<readonly OfferedArticle[]> =>
  (await api.request((client) => client.customerAcademySearch({ q: words, language }))).items;
