import { describe, expect, it } from 'vitest';
import { VisibilityRequiredError, WidgetNotAvailableError, InvalidServiceCatalogDataError } from '../service-catalog.errors.js';
import { isSeenIn, resolveVisibility } from '../visibility.js';
import type { Visibility, WidgetRef } from '../visibility.js';

const IBUILDER: WidgetRef = { kind: 'PRODUCT', id: '019a0000-0000-7000-8000-0000000000a1' };
const ICONSTRUYE: WidgetRef = { kind: 'PRODUCT_GROUP', id: '019a0000-0000-7000-8000-0000000000b2' };
const GONE: WidgetRef = { kind: 'PRODUCT', id: '019a0000-0000-7000-8000-0000000000c3' };
const some = (...widgets: WidgetRef[]): Visibility => ({ kind: 'SOME', widgets });

describe('isSeenIn: which components a customer of a widget sees (ADR-0173 §3, a customer of one system never gets another one’s)', () => {
  it.each<[string, Visibility, WidgetRef, boolean]>([
    ['every widget', { kind: 'ALL' }, IBUILDER, true],
    ['one added later, under every widget', { kind: 'ALL' }, GONE, true],
    ['its own widget', some(IBUILDER), IBUILDER, true],
    ['one of several', some(IBUILDER, ICONSTRUYE), ICONSTRUYE, true],
    ['another system’s widget', some(IBUILDER), ICONSTRUYE, false],
    ['the same id of the other kind', some(IBUILDER), { kind: 'PRODUCT_GROUP', id: IBUILDER.id }, false],
    ['no widget at all', some(), IBUILDER, false],
  ])('%s: %s', (_, visibility, widget, seen) => {
    expect(isSeenIn(visibility, widget)).toBe(seen);
  });
});

describe('resolveVisibility (ADR-0173 §3)', () => {
  it.each<[string, readonly WidgetRef[], Visibility]>([
    ['no widget: stored as seen in none', [], some()],
    ['one widget: that widget, never every one', [IBUILDER], some(IBUILDER)],
  ])('not chosen, %s', (_, available, expected) => {
    expect(resolveVisibility(undefined, undefined, available).unwrap()).toEqual(expected);
  });

  it('asks for the choice when the organization has several widgets', () => {
    expect(resolveVisibility(undefined, undefined, [IBUILDER, ICONSTRUYE]).unwrapErr()).toBeInstanceOf(VisibilityRequiredError);
  });

  it('refuses a widget the organization does not have, unless that visibility already stores it', () => {
    expect(resolveVisibility(some(GONE), undefined, [IBUILDER]).unwrapErr()).toBeInstanceOf(WidgetNotAvailableError);
    expect(resolveVisibility(some(GONE), some(IBUILDER), [IBUILDER]).unwrapErr()).toBeInstanceOf(WidgetNotAvailableError);
    expect(resolveVisibility(some(GONE, IBUILDER), some(GONE), [IBUILDER]).unwrap()).toEqual(some(GONE, IBUILDER));
  });

  it('takes every widget, and some, in one spelling of the ids', () => {
    expect(resolveVisibility({ kind: 'ALL' }, undefined, []).unwrap()).toEqual({ kind: 'ALL' });
    expect(resolveVisibility(some({ ...IBUILDER, id: IBUILDER.id.toUpperCase() }), undefined, [IBUILDER]).unwrap()).toEqual(some(IBUILDER));
  });

  it('refuses the same widget twice', () => {
    expect(resolveVisibility(some(IBUILDER, IBUILDER), undefined, [IBUILDER]).unwrapErr()).toBeInstanceOf(InvalidServiceCatalogDataError);
  });
});
