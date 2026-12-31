// @tasuke/widget/academy: the academy a product embeds in a page of its own (ADR-0170 §8). A file apart from the widget's, so that the help button weighs no more on every page. Importing it
// defines `<tasuke-academy>` and no other element.
export { TasukeAcademy } from './elements/academy.js';
export type { AcademyPlaceDetail } from './elements/academy.js';
export type { AcademyMenuPage, AcademyPlace } from './elements/academy-place.js';
export type { ArticleReadDetail } from './elements/article-reader.js';
export type { GetToken } from './api/token-source.js';
export type { Locale } from './i18n/messages.js';
