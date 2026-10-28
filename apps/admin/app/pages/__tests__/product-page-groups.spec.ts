import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { PRODUCT_GROUPS } from '../../utils/navigation';

/** A product configuration page names, above its title, the rail group that lists it: the eyebrow and the sidebar never disagree. */
const PAGES = fileURLToPath(new URL('../product/', import.meta.url));
const pageFile = (entry: string): string => join(PAGES, `${entry.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}.vue`);

describe('the section a product configuration page shows', () => {
  const cases = PRODUCT_GROUPS.flatMap((group) => group.entries.map((entry) => [entry, group.id] as const));

  it.each(cases)('%s is shown under the %s group of the rail', (entry, group) => {
    const source = readFileSync(pageFile(entry), 'utf8');
    expect(/<ConfigPage[^>]*\sgroup="([a-z]+)"/s.exec(source)?.[1]).toBe(group);
  });
});
