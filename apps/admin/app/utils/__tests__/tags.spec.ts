import { describe, expect, it } from 'vitest';
import type { Tag } from '@tasuke/sdk';
import { createLookup, EMPTY_DIRECTORY } from '../directory';
import { MAX_TAG_NAME_LENGTH, TAG_COLORS, addableTags, catalogRows, cleanTagName, tagHolding, tagViews } from '../tags';

const tag = (id: string, name: string, archived = false, color: Tag['color'] = null): Tag => ({ id, productId: 'p', name, color, archived });
const tags: Tag[] = [tag('t-churn', 'Riesgo de churn', false, 'red'), tag('t-old', 'Migración 2025', true), tag('t-vip', 'VIP', false, 'purple'), tag('t-arch', 'archivada', true)];
const lookup = createLookup({ ...EMPTY_DIRECTORY, tags });

describe('the palette of a tag (ADR-0091 §1)', () => {
  it('is the fixed palette of the API, in its order', () => {
    expect(TAG_COLORS).toEqual(['gray', 'red', 'orange', 'yellow', 'green', 'teal', 'blue', 'purple', 'pink']);
  });
});

describe('the name of a tag', () => {
  it('is trimmed and in NFC, as the API keeps it', () => {
    expect(cleanTagName('  Café  ')).toEqual({ ok: true, value: 'Café' });
  });

  it('is refused when empty or longer than 50 characters (code points)', () => {
    expect(cleanTagName('   ')).toEqual({ ok: false, reason: 'EMPTY' });
    expect(cleanTagName('😀'.repeat(MAX_TAG_NAME_LENGTH))).toMatchObject({ ok: true });
    expect(cleanTagName('a'.repeat(MAX_TAG_NAME_LENGTH + 1))).toEqual({ ok: false, reason: 'TOO_LONG' });
  });

  it('finds the tag that holds a name whatever its case, blanks or Unicode form, archived ones included (TAG_NAME_TAKEN offers restoring it)', () => {
    expect(tagHolding(tags, ' MIGRACIÓN 2025 ')?.id).toBe('t-old');
    expect(tagHolding(tags, 'Migración 2025')?.id).toBe('t-old');
    expect(tagHolding(tags, 'vip')?.id).toBe('t-vip');
    expect(tagHolding(tags, 'Nueva')).toBeUndefined();
  });
});

describe('the catalog screen', () => {
  it('lists the active tags by name first, then the archived ones', () => {
    expect(catalogRows(tags).map((row) => row.id)).toEqual(['t-churn', 't-vip', 't-arch', 't-old']);
  });
});

describe('the tags a ticket can take', () => {
  it('are the active tags it does not have, by name: an archived tag is never offered', () => {
    expect(addableTags(tags, ['t-vip']).map((row) => row.id)).toEqual(['t-churn']);
  });

  it('narrow to the names that contain what was typed, ignoring case and accents', () => {
    expect(addableTags(tags, [], 'CHURN').map((row) => row.id)).toEqual(['t-churn']);
    expect(addableTags(tags, [], 'vip ').map((row) => row.id)).toEqual(['t-vip']);
    expect(addableTags(tags, [], 'migra')).toEqual([]);
  });
});

describe('the tags shown on a ticket or a company', () => {
  it('keep the order given, with their name, color and whether they were archived', () => {
    expect(tagViews(['t-old', 't-churn'], lookup)).toEqual([
      { id: 't-old', name: 'Migración 2025', color: null, archived: true },
      { id: 't-churn', name: 'Riesgo de churn', color: 'red', archived: false },
    ]);
  });

  it('name an id the catalog does not know as unknown, never by the id', () => {
    expect(tagViews(['nope'], lookup)).toEqual([{ id: 'nope', name: undefined, color: null, archived: false }]);
  });
});
