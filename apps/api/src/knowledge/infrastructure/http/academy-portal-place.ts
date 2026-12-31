import { canonicalUuid } from '../../../shared/kernel/uuid.js';
import { LOOSE_SECTION } from '../../application/academy-sections.js';
import { PLACE_PARAMETERS } from '../../domain/academy-page.js';

/** The page of the academy that an address asks for (ADR-0188): the name and the value of each thing that is open, from the page of the menu up. */
export type PortalPlace = ReadonlyArray<readonly [name: string, value: string]>;

export const MENU_PAGES = ['courses', 'paths', 'progress', 'certificates', 'company'] as const;

/** What each may say. */
const valueOf = (name: (typeof PLACE_PARAMETERS)[number], value: string): string | undefined => {
  if (name === 'tasuke-page') return MENU_PAGES.find((page) => page === value);
  return name === 'tasuke-topic' && value === LOOSE_SECTION ? value : canonicalUuid(value);
};

/** What the query of the page, or the form that signs in, asks for: anyone can write either, so whatever can be no page is left out. */
export function portalPlaceOf(fields: unknown): PortalPlace {
  if (typeof fields !== 'object' || fields === null) return [];
  return PLACE_PARAMETERS.flatMap((name) => {
    const value = (fields as Readonly<Record<string, unknown>>)[name];
    const said = typeof value === 'string' ? valueOf(name, value) : undefined;
    return said === undefined ? [] : [[name, said] as const];
  });
}

export const writtenPlace = (place: PortalPlace): string => new URLSearchParams(Object.fromEntries(place)).toString();

/** The address in the portal of a place that was kept as text, which is read again: it comes back from the browser. */
export function portalAddressOf(written: string | null): string {
  const place = writtenPlace(portalPlaceOf(Object.fromEntries(new URLSearchParams(written ?? ''))));
  return place === '' ? '/' : `/?${place}`;
}
