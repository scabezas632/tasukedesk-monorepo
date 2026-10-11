import { describe, expect, it } from 'vitest';
import { OrganizationUnavailableError, createOrganizationLookup } from '../organization-lookup';
import type { FoundOrganization } from '../organization-lookup';

const ACME: FoundOrganization = { slug: 'acme', name: 'Acme Corp' };

/** A stand-in for the API's `GET /v1/tenants/by-slug/{slug}`: `acme` exists, `down` makes the API unreachable, anything else is not found. */
function world() {
  let now = 1_000_000;
  const asked: string[] = [];
  let answers: Record<string, FoundOrganization | undefined> = { acme: ACME };
  let down = false;
  const lookup = createOrganizationLookup({
    find: (slug) => {
      asked.push(slug);
      if (down) return Promise.reject(new Error('connect ECONNREFUSED'));
      return Promise.resolve(answers[slug]);
    },
    now: () => now,
    maxEntries: 3,
  });
  return {
    lookup,
    asked,
    advance: (ms: number) => void (now += ms),
    setDown: (value: boolean) => void (down = value),
    setAnswers: (value: Record<string, FoundOrganization | undefined>) => void (answers = value),
  };
}

describe('the organization lookup of the BFF (S9): a bounded cache over the API', () => {
  it('asks the API once and answers from the cache for 60 seconds', async () => {
    const w = world();
    expect(await w.lookup('acme')).toEqual(ACME);
    w.advance(59_999);
    expect(await w.lookup('acme')).toEqual(ACME);
    expect(w.asked).toEqual(['acme']);
    w.advance(1);
    await w.lookup('acme');
    expect(w.asked).toEqual(['acme', 'acme']);
  });

  it('remembers a slug nobody has for 10 seconds only', async () => {
    const w = world();
    expect(await w.lookup('globex')).toBeUndefined();
    w.advance(9_999);
    expect(await w.lookup('globex')).toBeUndefined();
    expect(w.asked).toEqual(['globex']);
    w.setAnswers({ acme: ACME, globex: { slug: 'globex', name: 'Globex' } });
    w.advance(1);
    expect(await w.lookup('globex')).toEqual({ slug: 'globex', name: 'Globex' });
  });

  it('fails closed when the API cannot answer, and remembers nothing of it', async () => {
    const w = world();
    w.setDown(true);
    await expect(w.lookup('acme')).rejects.toBeInstanceOf(OrganizationUnavailableError);
    w.setDown(false);
    expect(await w.lookup('acme')).toEqual(ACME);
    expect(w.asked).toEqual(['acme', 'acme']);
  });

  it('asks once for concurrent lookups of the same slug', async () => {
    const w = world();
    expect(await Promise.all([w.lookup('acme'), w.lookup('acme'), w.lookup('acme')])).toEqual([ACME, ACME, ACME]);
    expect(w.asked).toEqual(['acme']);
  });

  it('keeps at most maxEntries slugs, forgetting the least recently used one first', async () => {
    const w = world();
    for (const slug of ['a', 'b', 'c']) await w.lookup(slug);
    await w.lookup('a'); // a is used again: b is now the oldest
    await w.lookup('d');
    w.asked.length = 0;
    for (const slug of ['a', 'c', 'd']) await w.lookup(slug);
    expect(w.asked).toEqual([]);
    await w.lookup('b');
    expect(w.asked).toEqual(['b']);
  });
});
