import type { ArticleLanguage, ArticleStatus } from '@tasuke/sdk';
import type { IconName } from '../components/ui/icons';
import { attemptChange, MAX_ARTICLE_SUMMARY, MAX_ARTICLE_TITLE } from './articles';
import type { FormOutcome, KnowledgeApi } from './articles';
import { characterCount } from './product-config';
import { nameMatches } from './topic-tree';

/** What a course (ADR-0170 §5) and a path of courses (ADR-0177 §3) share in Dojo: an ordered way with words per language, a draft that is published and archived. */

// The limits of the API, written again: the panel only imports the SDK. A title and a description are as long as those of an article.
export const MAX_WAY_TITLE = MAX_ARTICLE_TITLE;
export const MAX_WAY_DESCRIPTION = MAX_ARTICLE_SUMMARY;

export interface Words {
  title: string;
  description: string;
}
export interface Worded extends Words {
  /** That of the title and the description, and what they say in the other one (ADR-0172 §5). */
  language: ArticleLanguage;
  translations: Array<Words & { language: ArticleLanguage }>;
}
export interface WayForm extends Worded {
  /** Whether finishing it gives a certificate (ADR-0170 §7). */
  certificate: boolean;
}
/** A way as the API has it. */
export interface Way extends WayForm {
  id: string;
  version: number;
  status: ArticleStatus;
  updatedAt: string;
  updatedBy: { displayName: string } | null;
}

/** What it says in a language: empty where nobody wrote it. */
export function wayWordsIn(form: Worded, language: ArticleLanguage): Words {
  const { title, description } = language === form.language ? form : (form.translations.find((translation) => translation.language === language) ?? { title: '', description: '' });
  return { title, description };
}
export const withWayWords = <Form extends Worded>(form: Form, language: ArticleLanguage, words: Partial<Words>): Form =>
  language === form.language ? { ...form, ...words } : { ...form, translations: [...form.translations.filter((translation) => translation.language !== language), { language, ...wayWordsIn(form, language), ...words }] };
export const isBlank = ({ title, description }: Words): boolean => title.trim() === '' && description.trim() === '';
/** Whether the customers are told of it in another language: only once its title and its description are both there, and whatever else it names there (`others`). */
export function translationStateOf(form: Worded, language: ArticleLanguage, others: readonly string[] = []): 'missing' | 'partial' | 'whole' {
  const { title, description } = wayWordsIn(form, language);
  if (isBlank({ title, description }) && others.every((one) => one === '')) return 'missing';
  return title.trim() === '' || description.trim() === '' || others.includes('') ? 'partial' : 'whole';
}
export const sameWords = (a: Worded, b: Worded): boolean =>
  a.language === b.language &&
  a.title === b.title &&
  a.description === b.description &&
  [...a.translations, ...b.translations].every(({ language }) => {
    const [one, other] = [wayWordsIn(a, language), wayWordsIn(b, language)];
    return (isBlank(one) && isBlank(other)) || (one.title === other.title && one.description === other.description);
  });
export const sameIds = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((id, at) => id === b[at]);

/** What is wrong with the words before they are sent. A draft needs a title; one the customers see, or are about to (`live`), a description too. */
export function wordErrors(form: Worded, live: boolean): Partial<Record<'title' | 'description' | 'translations', 'REQUIRED' | 'TOO_LONG'>> {
  const [title, description] = [characterCount(form.title.trim()), characterCount(form.description.trim())];
  const errors: ReturnType<typeof wordErrors> = {};
  if (title === 0) errors.title = 'REQUIRED';
  else if (title > MAX_WAY_TITLE) errors.title = 'TOO_LONG';
  if (description > MAX_WAY_DESCRIPTION) errors.description = 'TOO_LONG';
  else if (live && description === 0) errors.description = 'REQUIRED';
  if (form.translations.some((said) => characterCount(said.title.trim()) > MAX_WAY_TITLE || characterCount(said.description.trim()) > MAX_WAY_DESCRIPTION)) errors.translations = 'TOO_LONG';
  return errors;
}

/** Those of a list, in the order of the API: the archived ones apart, unless a search is looking for a title, which looks in all of them. */
export function waysShown<Item extends { readonly title: string; readonly status: ArticleStatus }>(items: readonly Item[], query: string): { readonly current: Item[]; readonly archived: Item[] } {
  if (query.trim() !== '') return { current: items.filter(({ title }) => nameMatches(title, query)), archived: [] };
  return { current: items.filter(({ status }) => status !== 'ARCHIVED'), archived: items.filter(({ status }) => status === 'ARCHIVED') };
}

export const MAX_LISTED_STEPS = 6;
/** What a way of the list shows as steps, `ending` being the steps after them (its exam, its certificate): past six, one step says how many more there are. */
export function listedSteps(ids: readonly string[], ending: number): { readonly shown: readonly string[]; readonly more: number } {
  if (ids.length + ending <= MAX_LISTED_STEPS) return { shown: ids, more: 0 };
  const shown = ids.slice(0, MAX_LISTED_STEPS - ending - 1);
  return { shown, more: ids.length - shown.length };
}
/** A step of a card of the list. `mark`: what its circle holds. */
export interface WayStep {
  readonly key: string;
  readonly mark: { readonly number: string } | { readonly icon: IconName };
  readonly title: string;
  readonly note?: string;
  readonly unpublished?: boolean;
  readonly ending?: boolean;
}

export type WayChange = 'publish' | 'archive' | 'restore';
export interface WayActions<Form, Item, Field extends string> {
  read(id: string): Promise<Item>;
  create(productId: string, form: Form): Promise<FormOutcome<{ readonly id: string; readonly version: number }, Field>>;
  save(id: string, expectedVersion: number, form: Form): Promise<FormOutcome<{ readonly version: number }, Field>>;
  change(id: string, change: WayChange, expectedVersion: number): Promise<FormOutcome<{ readonly version: number }, Field>>;
}
/** The calls of one kind of way through the BFF (`base`); a refusal of a change is an answer, never a rejection. A read rejects, as every read of the panel does. */
export function wayActions<Form extends object, Item, Field extends string>(api: KnowledgeApi, base: string, fields: readonly Field[]): WayActions<Form, Item, Field> {
  const urlOf = (id: string): string => `${base}/${encodeURIComponent(id)}`;
  const attempt = <T extends object = { readonly version: number }>(call: Promise<unknown>): Promise<FormOutcome<T, Field>> => attemptChange(call, fields);
  return {
    read: async (id) => (await api(urlOf(id))) as Item,
    create: (productId, form) => attempt<{ readonly id: string; readonly version: number }>(api(base, { method: 'POST', body: { productId, ...form } })),
    save: (id, expectedVersion, form) => attempt(api(urlOf(id), { method: 'PUT', body: { ...form, expectedVersion } })),
    change: (id, change, expectedVersion) => attempt(api(`${urlOf(id)}/${change}`, { method: 'POST', body: { expectedVersion } })),
  };
}
