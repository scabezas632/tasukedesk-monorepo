import { afterEach, describe, expect, it, vi } from 'vitest';
import { clampPanelSize, clearPanelSize, draggedSize, keyboardResize, panelLimits, panelSizeKey, parsePanelSize, readPanelSize, writePanelSize } from '../panel-size.js';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** Storage that refuses everything, as a private window or a blocked site does. */
const refusingStorage = (): Storage =>
  ({
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
    removeItem: () => {
      throw new Error('SecurityError');
    },
  }) as unknown as Storage;

const limits = { minWidth: 320, minHeight: 384, maxWidth: 1000, maxHeight: 700 };

describe('panelSizeKey', () => {
  it('keeps the size of a product and of a group apart, even when their keys are the same text', () => {
    expect(panelSizeKey('prod-1', undefined)).toBe('tasuke.widget.panel-size:prod-1');
    expect(panelSizeKey(undefined, 'prod-1')).toBe('tasuke.widget.panel-size:group:prod-1');
    expect(panelSizeKey(' prod-1 ', undefined)).toBe('tasuke.widget.panel-size:prod-1');
  });

  it('has no key without a product or a group, or with both (a configuration error)', () => {
    expect(panelSizeKey(undefined, undefined)).toBeUndefined();
    expect(panelSizeKey('  ', '')).toBeUndefined();
    expect(panelSizeKey('prod-1', 'group-1')).toBeUndefined();
  });
});

describe('parsePanelSize', () => {
  it('reads a width and a height in pixels', () => {
    expect(parsePanelSize('{"width":480,"height":620}')).toEqual({ width: 480, height: 620 });
  });

  it.each([
    ['absent', null],
    ['not JSON', '{width:480'],
    ['not an object', '[480,620]'],
    ['a missing height', '{"width":480}'],
    ['a text width', '{"width":"480","height":620}'],
    ['a zero width', '{"width":0,"height":620}'],
    ['a negative height', '{"width":480,"height":-1}'],
    ['a null value', 'null'],
  ])('ignores a value that is %s', (_, raw) => {
    expect(parsePanelSize(raw)).toBeUndefined();
  });

  it('keeps only the two numbers', () => {
    expect(parsePanelSize('{"width":480,"height":620,"extra":"x"}')).toEqual({ width: 480, height: 620 });
  });
});

describe('the stored size', () => {
  it('is written, read back and removed under its key', () => {
    writePanelSize('tasuke.widget.panel-size:prod-1', { width: 500, height: 600 });
    expect(localStorage.getItem('tasuke.widget.panel-size:prod-1')).toBe('{"width":500,"height":600}');
    expect(readPanelSize('tasuke.widget.panel-size:prod-1')).toEqual({ width: 500, height: 600 });
    clearPanelSize('tasuke.widget.panel-size:prod-1');
    expect(localStorage.getItem('tasuke.widget.panel-size:prod-1')).toBeNull();
    expect(readPanelSize('tasuke.widget.panel-size:prod-1')).toBeUndefined();
  });

  it('is absent when what is stored is not a size', () => {
    localStorage.setItem('tasuke.widget.panel-size:prod-1', 'large');
    expect(readPanelSize('tasuke.widget.panel-size:prod-1')).toBeUndefined();
  });

  it('never throws when the browser refuses its storage', () => {
    vi.stubGlobal('localStorage', refusingStorage());
    expect(readPanelSize('tasuke.widget.panel-size:prod-1')).toBeUndefined();
    expect(() => writePanelSize('tasuke.widget.panel-size:prod-1', { width: 500, height: 600 })).not.toThrow();
    expect(() => clearPanelSize('tasuke.widget.panel-size:prod-1')).not.toThrow();
  });
});

describe('panelLimits', () => {
  it('goes from 20rem × 24rem to the viewport less its edges and the space the pill takes', () => {
    // 16 px per rem: 1.5rem edges, a 3rem pill. Width: 1280 - 2 × 24; height: 800 - 48 - 3 × 24.
    expect(panelLimits({ width: 1280, height: 800 }, 16)).toEqual({ minWidth: 320, minHeight: 384, maxWidth: 1232, maxHeight: 680 });
  });

  it('follows the root font size', () => {
    expect(panelLimits({ width: 1280, height: 800 }, 20)).toEqual({ minWidth: 400, minHeight: 480, maxWidth: 1220, maxHeight: 650 });
  });
});

describe('clampPanelSize', () => {
  it('keeps a size inside the limits as it is', () => {
    expect(clampPanelSize({ width: 500, height: 600 }, limits)).toEqual({ width: 500, height: 600 });
  });

  it('stops at the minimum and at the maximum', () => {
    expect(clampPanelSize({ width: 100, height: 100 }, limits)).toEqual({ width: 320, height: 384 });
    expect(clampPanelSize({ width: 3000, height: 3000 }, limits)).toEqual({ width: 1000, height: 700 });
  });

  it('lets the viewport win when it is smaller than the minimum', () => {
    expect(clampPanelSize({ width: 500, height: 500 }, { ...limits, maxWidth: 300, maxHeight: 350 })).toEqual({ width: 300, height: 350 });
  });

  it('rounds to whole pixels', () => {
    expect(clampPanelSize({ width: 500.4, height: 600.6 }, limits)).toEqual({ width: 500, height: 601 });
  });
});

describe('draggedSize', () => {
  it('grows the panel when the handle goes up and to the left, and shrinks it the other way', () => {
    const start = { size: { width: 400, height: 500 }, x: 600, y: 200 };
    expect(draggedSize(start, 550, 150)).toEqual({ width: 450, height: 550 });
    expect(draggedSize(start, 620, 260)).toEqual({ width: 380, height: 440 });
  });
});

describe('keyboardResize', () => {
  const size = { width: 400, height: 500 };

  it('grows by 1rem with the up and left arrows and shrinks with the down and right ones', () => {
    expect(keyboardResize(size, { key: 'ArrowUp', shiftKey: false }, 16)).toEqual({ kind: 'resize', size: { width: 400, height: 516 } });
    expect(keyboardResize(size, { key: 'ArrowLeft', shiftKey: false }, 16)).toEqual({ kind: 'resize', size: { width: 416, height: 500 } });
    expect(keyboardResize(size, { key: 'ArrowDown', shiftKey: false }, 16)).toEqual({ kind: 'resize', size: { width: 400, height: 484 } });
    expect(keyboardResize(size, { key: 'ArrowRight', shiftKey: false }, 16)).toEqual({ kind: 'resize', size: { width: 384, height: 500 } });
  });

  it('takes 4rem steps with Shift', () => {
    expect(keyboardResize(size, { key: 'ArrowUp', shiftKey: true }, 16)).toEqual({ kind: 'resize', size: { width: 400, height: 564 } });
    expect(keyboardResize(size, { key: 'ArrowRight', shiftKey: true }, 16)).toEqual({ kind: 'resize', size: { width: 336, height: 500 } });
  });

  it('goes back to the initial size with Home', () => {
    expect(keyboardResize(size, { key: 'Home', shiftKey: false }, 16)).toEqual({ kind: 'reset' });
  });

  it('leaves every other key alone', () => {
    expect(keyboardResize(size, { key: 'Enter', shiftKey: false }, 16)).toBeUndefined();
    expect(keyboardResize(size, { key: 'End', shiftKey: false }, 16)).toBeUndefined();
  });
});
