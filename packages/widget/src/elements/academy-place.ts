/** The pages of the menu that a place names; a topic is one too, by its id. `progress` is of a portal, where it has what `certificates` has inside a product: each one takes the name of the other. */
export type AcademyMenuPage = 'courses' | 'paths' | 'progress' | 'certificates' | 'company';

/**
 * Where the customer is (ADR-0188): each thing that is open, by its id, from the page of the menu up; nothing is the home. A page keeps it in its address, each name after `tasuke-`, and gives it
 * back. An exam is not in it, nor what they search for, which stays with them.
 */
export interface AcademyPlace {
  readonly page?: AcademyMenuPage;
  /** In place of `page`. */
  readonly topic?: string;
  readonly path?: string;
  readonly course?: string;
  readonly article?: string;
  /** What gives the certificate that is open: the article, the course or the path. */
  readonly certificate?: string;
}

const PAGES: readonly string[] = ['courses', 'paths', 'progress', 'certificates', 'company'] satisfies readonly AcademyMenuPage[];
/** The topic of what has none, in the API. */
const LOOSE = 'other';
const ID = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
const KEYS = ['page', 'topic', 'path', 'course', 'article', 'certificate'] as const satisfies ReadonlyArray<keyof AcademyPlace>;

/** Whether it can be asked for. An article says by itself that it cannot be read. */
const CAN_BE: Readonly<Record<keyof AcademyPlace, (value: string) => boolean>> = {
  page: (value) => PAGES.includes(value),
  topic: (value) => value === LOOSE || ID.test(value),
  path: (value) => ID.test(value),
  course: (value) => ID.test(value),
  article: () => true,
  certificate: (value) => ID.test(value),
};

/** The place that somebody else wrote, without what can be none: anyone can write an address. */
function placeOf(valueOf: (key: keyof AcademyPlace) => unknown): AcademyPlace {
  const said = KEYS.flatMap((key) => {
    const value = valueOf(key);
    const id = typeof value === 'string' ? value.trim() : '';
    return id !== '' && CAN_BE[key](id) ? [[key, id] as const] : [];
  });
  return Object.fromEntries(said);
}

export const checkedPlace = (place: AcademyPlace | null | undefined): AcademyPlace => placeOf((key) => place?.[key]);

/** The one that the address of the page asks for: how a link that somebody shared arrives (ADR-0170 §8). */
export function placeInAddress(search: string): AcademyPlace {
  const asked = new URLSearchParams(search);
  return placeOf((key) => asked.get(`tasuke-${key}`));
}

export const isSamePlace = (one: AcademyPlace, other: AcademyPlace): boolean => KEYS.every((key) => one[key] === other[key]);
