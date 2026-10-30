import type { Tag, TagColor } from '@tasuke/sdk';
import type { Lookup } from './directory';

/** ADR-0091 §1: the fixed palette of a tag, in the API's order (`TAG_COLOR_VALUES` of the contracts). Each color is a token of `assets/css/tokens.css` (`--color-tag-<color>`). */
export const TAG_COLORS = ['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink'] as const satisfies readonly TagColor[];
// A color the API adds to its palette breaks the typecheck here, instead of reaching a chip without a token.
const PALETTE_IS_COMPLETE: Exclude<TagColor, (typeof TAG_COLORS)[number]> extends never ? true : never = true;
void PALETTE_IS_COMPLETE;

/** ADR-0091 §1 (L5): a tag name is 1 to 50 characters; a ticket and a company in a product take at most 50 tags each. The API decides again. */
export const MAX_TAG_NAME_LENGTH = 50;
export const MAX_TAGS_PER_TICKET = 50;

const trimmed = (text: string): string => text.trim().normalize('NFC');

/** The name as the API keeps it: trimmed and in NFC, 1 to 50 characters (code points). */
export function cleanTagName(text: string): { readonly ok: true; readonly value: string } | { readonly ok: false; readonly reason: 'EMPTY' | 'TOO_LONG' } {
  const value = trimmed(text);
  if (value === '') return { ok: false, reason: 'EMPTY' };
  return [...value].length > MAX_TAG_NAME_LENGTH ? { ok: false, reason: 'TOO_LONG' } : { ok: true, value };
}

/** What makes two names the same tag for the API (`tagNameKey`): case, surrounding blanks and the Unicode form do not count. */
const nameKey = (name: string): string => trimmed(name).toLowerCase();

/**
 * The tag of the catalog that holds this name, archived ones included (the name is unique among all of them, ADR-0091 §1). A `TAG_NAME_TAKEN` refusal names no tag, so the panel
 * finds the holder in the catalog it already read, to offer restoring an archived one.
 */
export const tagHolding = (tags: readonly Tag[], name: string): Tag | undefined => tags.find((tag) => nameKey(tag.name) === nameKey(name));

const byName = (a: Tag, b: Tag): number => a.name.localeCompare(b.name);

/** The catalog as its screen lists it: the active tags by name, then the archived ones by name. */
export const catalogRows = (tags: readonly Tag[]): Tag[] => [...tags.filter((tag) => !tag.archived).sort(byName), ...tags.filter((tag) => tag.archived).sort(byName)];

/** Text compared the way a person searches: no case, no accents. */
const folded = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();

/** The tags that can still be added (ADR-0091 §2): the ACTIVE ones that are not there yet, by name, narrowed to the names that contain `typed`. An archived tag is never offered. */
export function addableTags(tags: readonly Tag[], present: readonly string[], typed = ''): Tag[] {
  const wanted = folded(typed);
  return tags.filter((tag) => !tag.archived && !present.includes(tag.id) && folded(tag.name).includes(wanted)).sort(byName);
}

/** A tag as a chip shows it. `name` is `undefined` for an id the catalog does not know: the chip shows a dash, never the id. */
export interface TagView {
  readonly id: string;
  readonly name: string | undefined;
  readonly color: TagColor | null;
  readonly archived: boolean;
}

/** The tags of a ticket or a company in the order they have them, named from the catalog of their product; an archived one stays, marked (ADR-0091 §1). */
export const tagViews = (ids: readonly string[], lookup: Lookup): TagView[] =>
  ids.map((id) => {
    const tag = lookup.tag(id);
    return { id, name: tag?.name, color: tag?.color ?? null, archived: tag?.archived ?? false };
  });
