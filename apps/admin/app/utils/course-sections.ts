import type { ArticleLanguage } from '@tasuke/sdk';
import { movedIds } from './moved-ids';

/**
 * ADR-0177 §2: the articles of a course, whole or split among sections. With sections every article is in exactly one and `articleIds` is theirs one after another, so every change
 * of them goes through here.
 */
export interface CourseSectionForm {
  title: string;
  /** Of the title, in the languages other than that of the course. */
  translations: Array<{ language: ArticleLanguage; title: string }>;
  articleIds: string[];
}
export interface Arrangement {
  articleIds: string[];
  sections: CourseSectionForm[];
}

const divided = (sections: CourseSectionForm[]): Arrangement => ({ sections, articleIds: sections.flatMap((section) => section.articleIds) });
const holding = ({ sections }: Arrangement, at: number, articleIds: string[]): Arrangement => divided(sections.map((section, i) => (i === at ? { ...section, articleIds } : section)));

/** The title of a section in a language, `original` being that of the course: empty where nobody wrote it. */
export const sectionTitleIn = (section: CourseSectionForm, original: ArticleLanguage, language: ArticleLanguage): string =>
  language === original ? section.title : (section.translations.find((translation) => translation.language === language)?.title ?? '');
export const withSectionTitle = (section: CourseSectionForm, original: ArticleLanguage, language: ArticleLanguage, title: string): CourseSectionForm =>
  language === original ? { ...section, title } : { ...section, translations: [...section.translations.filter((translation) => translation.language !== language), { language, title }] };

/** The first takes all the articles there are; the next ones open empty, at the end. */
export const sectionAdded = ({ sections, articleIds }: Arrangement): Arrangement => ({
  articleIds,
  sections: [...sections, { title: '', translations: [], articleIds: sections.length === 0 ? [...articleIds] : [] }],
});

/** Its articles go to the one before, or to the start of the next one; the only one leaves them as they are. */
export function sectionRemoved({ sections, articleIds }: Arrangement, at: number): Arrangement {
  const removed = sections[at]?.articleIds ?? [];
  if (sections.length === 1) return { articleIds, sections: [] };
  const left = sections.filter((_, i) => i !== at);
  const heir = Math.max(at - 1, 0);
  return divided(left.map((section, i) => (i !== heir ? section : { ...section, articleIds: at === 0 ? [...removed, ...section.articleIds] : [...section.articleIds, ...removed] })));
}

export function sectionMoved({ sections }: Arrangement, at: number, offset: -1 | 1): Arrangement | undefined {
  const [one, other] = [sections[at], sections[at + offset]];
  if (one === undefined || other === undefined) return undefined;
  return divided(sections.map((section, i) => (i === at ? other : i === at + offset ? one : section)));
}

/** One place up or down; past the edge of its section it goes into the one beside. `undefined` when it cannot move that way. */
export function articleMoved(arrangement: Arrangement, id: string, offset: -1 | 1): Arrangement | undefined {
  const { sections, articleIds } = arrangement;
  if (sections.length === 0) {
    const next = movedIds(articleIds, id, offset);
    return next === undefined ? undefined : { sections, articleIds: next };
  }
  const at = sections.findIndex((section) => section.articleIds.includes(id));
  const inside = sections[at]?.articleIds ?? [];
  const moved = movedIds(inside, id, offset);
  if (moved !== undefined) return holding(arrangement, at, moved);
  const beside = sections[at + offset];
  if (beside === undefined) return undefined;
  const joined = offset === -1 ? [...beside.articleIds, id] : [id, ...beside.articleIds];
  return holding(holding(arrangement, at, inside.filter((other) => other !== id)), at + offset, joined);
}

export const articleRemoved = ({ sections, articleIds }: Arrangement, id: string): Arrangement =>
  sections.length === 0 ? { sections, articleIds: articleIds.filter((other) => other !== id) } : divided(sections.map((section) => ({ ...section, articleIds: section.articleIds.filter((other) => other !== id) })));

/** `at`: how many articles of its section, or of the course without sections, go before it. */
export function articleAdded(arrangement: Arrangement, section: number, at: number, id: string): Arrangement {
  const inside = arrangement.sections[section]?.articleIds ?? arrangement.articleIds;
  const next = [...inside.slice(0, at), id, ...inside.slice(at)];
  return arrangement.sections.length === 0 ? { sections: [], articleIds: next } : holding(arrangement, section, next);
}
