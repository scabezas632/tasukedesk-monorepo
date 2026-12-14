import { describe, expect, it } from 'vitest';
import { PANEL_RESERVE, clampPanelWidth, keyedPanelWidth, panelTrack, panelWidthKey, readPanelWidth, storePanelWidth } from '../panel-width';

const memoryStorage = (entries: Record<string, string> = {}) => {
  const values = new Map(Object.entries(entries));
  return { values, getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => void values.set(key, value), removeItem: (key: string) => void values.delete(key) };
};
const refusing = {
  getItem: (): string | null => {
    throw new Error('refused');
  },
  setItem: (): void => {
    throw new Error('refused');
  },
  removeItem: (): void => {
    throw new Error('refused');
  },
};
const key = (name: string, extra: Partial<KeyboardEvent> = {}) => ({ key: name, shiftKey: false, ctrlKey: false, altKey: false, metaKey: false, ...extra });
const LIMITS = { min: 22, max: 60 };

describe('the width of a side panel', () => {
  it('stops at its limits, and keeps its minimum when there is no room for both', () => {
    expect(clampPanelWidth(30, LIMITS)).toBe(30);
    expect(clampPanelWidth(10, LIMITS)).toBe(22);
    expect(clampPanelWidth(90, LIMITS)).toBe(60);
    expect(clampPanelWidth(30, { min: 22, max: 15 })).toBe(22);
  });

  it('is drawn between its minimum and what leaves room for the content beside it, whatever the size of the window', () => {
    expect(panelTrack(36.5, 22)).toBe(`clamp(22rem, 36.5rem, calc(100% - ${PANEL_RESERVE}rem))`);
  });

  it('grows with the left arrow and shrinks with the right one, by 1rem, or 4rem with Shift', () => {
    expect(keyedPanelWidth(key('ArrowLeft'), 30, LIMITS)).toEqual({ width: 31 });
    expect(keyedPanelWidth(key('ArrowRight'), 30, LIMITS)).toEqual({ width: 29 });
    expect(keyedPanelWidth(key('ArrowLeft', { shiftKey: true }), 30, LIMITS)).toEqual({ width: 34 });
    expect(keyedPanelWidth(key('ArrowRight', { shiftKey: true }), 30, LIMITS)).toEqual({ width: 26 });
    expect(keyedPanelWidth(key('ArrowRight'), 22, LIMITS)).toEqual({ width: 22 });
  });

  it('goes to its narrowest with Home, its widest with End and its first width with Enter', () => {
    expect(keyedPanelWidth(key('Home'), 30, LIMITS)).toEqual({ width: 22 });
    expect(keyedPanelWidth(key('End'), 30, LIMITS)).toEqual({ width: 60 });
    expect(keyedPanelWidth(key('Enter'), 30, LIMITS)).toEqual({ width: undefined });
  });

  it('leaves every other key, and the shortcuts of the browser, alone', () => {
    for (const name of ['ArrowUp', 'ArrowDown', 'j', 'Escape', 'Tab']) expect(keyedPanelWidth(key(name), 30, LIMITS)).toBeUndefined();
    for (const modifier of ['ctrlKey', 'altKey', 'metaKey'] as const) expect(keyedPanelWidth(key('ArrowLeft', { [modifier]: true }), 30, LIMITS)).toBeUndefined();
  });
});

describe('the width this browser keeps', () => {
  it('is kept apart for each panel, and forgotten when the panel goes back to its first width', () => {
    const storage = memoryStorage();
    storePanelWidth('ticket', 36.5, storage);
    expect(readPanelWidth('ticket', storage)).toBe(36.5);
    expect(readPanelWidth('workflow', storage)).toBeUndefined();
    storePanelWidth('ticket', undefined, storage);
    expect(storage.values.has(panelWidthKey('ticket'))).toBe(false);
  });

  it('ignores a value that is not a width', () => {
    for (const value of ['', 'wide', '0', '-3', 'NaN', 'Infinity', '{}']) expect(readPanelWidth('ticket', memoryStorage({ [panelWidthKey('ticket')]: value })), value).toBeUndefined();
  });

  it('is not an error when the browser refuses its storage', () => {
    expect(readPanelWidth('ticket', refusing)).toBeUndefined();
    expect(readPanelWidth('ticket', null)).toBeUndefined();
    expect(() => storePanelWidth('ticket', 30, refusing)).not.toThrow();
    expect(() => storePanelWidth('ticket', undefined, refusing)).not.toThrow();
    expect(() => storePanelWidth('ticket', 30, null)).not.toThrow();
  });
});
