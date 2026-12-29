import type { ArticleLanguage, ArticleStatus } from '@tasuke/sdk';
import type { Way, WayForm, Words } from '../../utils/ways';

/** What it says in a language: who it is for too, when it is something that says it (ADR-0178 §2). */
export interface WaySays extends Words {
  audience?: string;
}

/** What `WayEditor` needs to be told of what it edits (ADR-0177 §3): a course, or a path of courses. */
export interface WayKind<Form extends WayForm, Item extends Way> {
  /** Names its texts (`dojo.{one}`, `dojo.{many}`), its parts and the address of its pages. */
  readonly one: 'course' | 'path';
  readonly many: 'courses' | 'paths';
  /** Its name in the addresses of the BFF. */
  readonly api: 'courses' | 'learning-paths';
  /** The field of what it walks, and the code of the refusal of its fields. */
  readonly listField: string;
  readonly invalid: string;
  empty(): Form;
  formOf(source: Form | Item): Form;
  same(a: Form, b: Form): boolean;
  errors(form: Form, live: boolean): Partial<Record<string, 'REQUIRED' | 'TOO_LONG'>>;
  wordsIn(form: Form, language: ArticleLanguage): WaySays;
  withWords(form: Form, language: ArticleLanguage, words: Partial<WaySays>): Form;
  inItsLanguage(form: Form): Form;
  translationState(form: Form, language: ArticleLanguage): 'missing' | 'partial' | 'whole';
  /** Which sentence says what is still to be written in a language that is not whole. */
  translationLeft(form: Form, language: ArticleLanguage): 'left' | 'audience' | 'sections';
  /** Whether something besides its words is written in another language. */
  otherTranslated(form: Form): boolean;
  invalidTranslation(form: Form): string;
  reason(field: string, reason: string): { readonly key: string; readonly max: number };
  /** Whether it names something the page does not have. */
  stale(item: Item): boolean;
}

/** What a place of a way can take in (`CourseInsert`): an article of a course, or a course of a path. */
export interface Insertable {
  readonly id: string;
  readonly title: string;
  readonly status: ArticleStatus;
}
/** A step of a way being built (`CourseArticles`). */
export interface Walked extends Insertable {
  readonly topicIds?: readonly string[];
  readonly hasDraft?: boolean;
}
