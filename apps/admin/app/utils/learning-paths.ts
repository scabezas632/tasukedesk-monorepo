import type { ArticleLanguage, LearningPath, LearningPathListItem } from '@tasuke/sdk';
import { attemptChange, MAX_ARTICLE_SUMMARY, MAX_ARTICLE_TITLE } from './articles';
import type { FormOutcome, FormRefusal, KnowledgeApi } from './articles';
import { characterCount } from './product-config';
import { nameMatches } from './topic-tree';

/** The learning paths of Dojo (ADR-0170 §5): what a form holds and checks, what the list shows, and the calls through the BFF. The API judges the rest. */

// The limits of the API, written again: the panel only imports the SDK. A title and a description are as long as those of an article.
export const MAX_PATH_TITLE = MAX_ARTICLE_TITLE;
export const MAX_PATH_DESCRIPTION = MAX_ARTICLE_SUMMARY;
export const MAX_PATH_ARTICLES = 50;

export interface LearningPathForm {
  title: string;
  description: string;
  /** In the order somebody learns best. */
  articleIds: string[];
  /** Whether finishing it gives a certificate (ADR-0170 §7). */
  certificate: boolean;
  /** That of the title and the description, and what they say in the other one (ADR-0172 §5). */
  language: ArticleLanguage;
  translations: Array<PathWords & { language: ArticleLanguage }>;
}
export interface PathWords {
  title: string;
  description: string;
}
export type LearningPathFormField = Exclude<keyof LearningPathForm, 'certificate' | 'language'>;
const PATH_FORM_FIELDS: readonly LearningPathFormField[] = ['title', 'description', 'articleIds', 'translations'];

export const emptyPathForm = (): LearningPathForm => ({ title: '', description: '', articleIds: [], certificate: false, language: 'es', translations: [] });
export const pathForm = ({ title, description, articleIds, certificate, language, translations }: Pick<LearningPath, keyof LearningPathForm>): LearningPathForm => ({
  title,
  description,
  articleIds: [...articleIds],
  certificate,
  language,
  translations: translations.map((translation) => ({ language: translation.language, title: translation.title, description: translation.description })),
});

/** What a path says in a language: empty where nobody wrote it. */
export function pathWordsIn(form: LearningPathForm, language: ArticleLanguage): PathWords {
  const { title, description } = language === form.language ? form : (form.translations.find((translation) => translation.language === language) ?? { title: '', description: '' });
  return { title, description };
}
export const withPathWords = (form: LearningPathForm, language: ArticleLanguage, words: Partial<PathWords>): LearningPathForm =>
  language === form.language ? { ...form, ...words } : { ...form, translations: [...form.translations.filter((translation) => translation.language !== language), { language, ...pathWordsIn(form, language), ...words }] };
const isBlank = ({ title, description }: PathWords): boolean => title.trim() === '' && description.trim() === '';
/** A path opens in Spanish. When all that was written of it is in the other language, that one is its own. */
export function inItsLanguage(form: LearningPathForm): LearningPathForm {
  const written = form.translations.find(({ title }) => title.trim() !== '');
  if (written === undefined || !isBlank(form)) return form;
  return { ...form, ...written, translations: form.translations.filter((translation) => translation !== written) };
}
/** Whether the customers are told of it in another language: only once its title and its description are both there. */
export function pathTranslationState(form: LearningPathForm, language: ArticleLanguage): 'missing' | 'partial' | 'whole' {
  const { title, description } = pathWordsIn(form, language);
  if (isBlank({ title, description })) return 'missing';
  return title.trim() === '' || description.trim() === '' ? 'partial' : 'whole';
}
const sameTranslations = (a: LearningPathForm, b: LearningPathForm): boolean =>
  [...a.translations, ...b.translations].every(({ language }) => {
    const [one, other] = [pathWordsIn(a, language), pathWordsIn(b, language)];
    return (isBlank(one) && isBlank(other)) || (one.title === other.title && one.description === other.description);
  });
export const samePathForm = (a: LearningPathForm, b: LearningPathForm): boolean =>
  a.language === b.language && sameTranslations(a, b) && a.title === b.title && a.description === b.description && a.certificate === b.certificate && a.articleIds.length === b.articleIds.length && a.articleIds.every((id, at) => id === b.articleIds[at]);

/** A reason of the API (`REQUIRED`, `TOO_LONG`), found here first so that the agent need not wait for it. */
export type LearningPathFormErrors = Partial<Record<LearningPathFormField, 'REQUIRED' | 'TOO_LONG'>>;
/**
 * A draft needs a title. One the customers see, or are about to (`live`), needs a description and an article too. Whether they can read any of its articles is left to the API: the list on
 * screen may be older than what somebody just published.
 */
export function pathFormErrors(form: LearningPathForm, live: boolean): LearningPathFormErrors {
  const [title, description] = [characterCount(form.title.trim()), characterCount(form.description.trim())];
  const errors: LearningPathFormErrors = {};
  if (title === 0) errors.title = 'REQUIRED';
  else if (title > MAX_PATH_TITLE) errors.title = 'TOO_LONG';
  if (description > MAX_PATH_DESCRIPTION) errors.description = 'TOO_LONG';
  else if (live && description === 0) errors.description = 'REQUIRED';
  if (form.translations.some((said) => characterCount(said.title.trim()) > MAX_PATH_TITLE || characterCount(said.description.trim()) > MAX_PATH_DESCRIPTION)) errors.translations = 'TOO_LONG';
  if (form.articleIds.length > MAX_PATH_ARTICLES) errors.articleIds = 'TOO_LONG';
  else if (live && form.articleIds.length === 0) errors.articleIds = 'REQUIRED';
  return errors;
}

/** The paths of the list, in the order of the API: the archived ones apart, unless a search is looking for a title, which looks in all of them. */
export function pathsShown(paths: readonly LearningPathListItem[], query: string): { readonly current: LearningPathListItem[]; readonly archived: LearningPathListItem[] } {
  if (query.trim() !== '') return { current: paths.filter(({ title }) => nameMatches(title, query)), archived: [] };
  return { current: paths.filter(({ status }) => status !== 'ARCHIVED'), archived: paths.filter(({ status }) => status === 'ARCHIVED') };
}

export const MAX_LISTED_STEPS = 6;
/** The articles a path of the list shows as steps, `ending` being the steps after them (its exam, its certificate): past six, one step says how many articles more there are. */
export function listedSteps(articleIds: readonly string[], ending: number): { readonly shown: readonly string[]; readonly more: number } {
  if (articleIds.length + ending <= MAX_LISTED_STEPS) return { shown: articleIds, more: 0 };
  const shown = articleIds.slice(0, MAX_LISTED_STEPS - ending - 1);
  return { shown, more: articleIds.length - shown.length };
}

export type LearningPathRefusal = FormRefusal<LearningPathFormField>;
export type LearningPathOutcome<T extends object = { readonly version: number }> = FormOutcome<T, LearningPathFormField>;
export type LearningPathChange = 'publish' | 'archive' | 'restore';

/** The learning paths through the BFF; a refusal of a change is an answer, never a rejection. A read rejects, as every read of the panel does. */
export function learningPathActions(api: KnowledgeApi) {
  const PATHS = '/api/knowledge/learning-paths';
  const urlOf = (id: string): string => `${PATHS}/${encodeURIComponent(id)}`;
  const attempt = <T extends object = { readonly version: number }>(call: Promise<unknown>): Promise<LearningPathOutcome<T>> => attemptChange(call, PATH_FORM_FIELDS);
  return {
    read: async (id: string): Promise<LearningPath> => (await api(urlOf(id))) as LearningPath,
    create: (productId: string, form: LearningPathForm) => attempt<{ readonly id: string; readonly version: number }>(api(PATHS, { method: 'POST', body: { productId, ...form } })),
    save: (id: string, expectedVersion: number, form: LearningPathForm) => attempt(api(urlOf(id), { method: 'PUT', body: { ...form, expectedVersion } })),
    change: (id: string, change: LearningPathChange, expectedVersion: number) => attempt(api(`${urlOf(id)}/${change}`, { method: 'POST', body: { expectedVersion } })),
  };
}
export type LearningPathActions = ReturnType<typeof learningPathActions>;
