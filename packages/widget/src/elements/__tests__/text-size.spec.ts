import { afterEach, describe, expect, it, vi } from 'vitest';
import { chooseTextSize, followTextSize, nextTextSize, TEXT_SIZES, textSizeOf } from '../text-size.js';

const KEY = 'tasuke.widget.text-size';
const CHANGED = 'tasuke-internal-text-size';

/** ADR-0175 §3: the size of the text is of the person who reads, so the browser keeps one, whatever product they open. */
describe('the size of the text the customer reads', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    chooseTextSize(100);
    localStorage.clear();
  });

  it('is 100 % until they choose another, and grows in four steps up to 150 %', () => {
    expect(textSizeOf()).toBe(100);
    expect(TEXT_SIZES).toEqual([100, 115, 130, 150]);
    expect(TEXT_SIZES.map((size) => nextTextSize(size, 1))).toEqual([115, 130, 150, undefined]);
    expect(TEXT_SIZES.map((size) => nextTextSize(size, -1))).toEqual([undefined, 100, 115, 130]);
  });

  it('is kept by the browser', () => {
    chooseTextSize(130);
    expect(localStorage.getItem(KEY)).toBe('130');
    expect(textSizeOf()).toBe(130);
  });

  it.each(['90', '1000', 'big', '', '115.5'])('ignores a kept value that is none of its sizes: «%s»', (kept) => {
    localStorage.setItem(KEY, kept);
    expect(textSizeOf()).toBe(100);
  });

  it('lasts for the life of the page where storage fails', () => {
    const failing = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: failing, setItem: failing });
    chooseTextSize(115);
    expect(textSizeOf()).toBe(115);
  });

  it('tells whoever follows it, until they stop', () => {
    const heard = vi.fn();
    const stop = followTextSize(heard);
    chooseTextSize(115);
    stop();
    chooseTextSize(130);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  // The help button and the academy are two files on one page (ADR-0170 §8), each with its own copy of this module: only the window is common to both.
  it('hears the choice made in the other file of the page, also where storage fails', () => {
    const failing = () => {
      throw new Error('blocked');
    };
    vi.stubGlobal('localStorage', { getItem: failing, setItem: failing });
    const heard = vi.fn();
    const stop = followTextSize(heard);
    window.dispatchEvent(new CustomEvent(CHANGED, { detail: 150 }));
    expect(heard).toHaveBeenCalledTimes(1);
    expect(textSizeOf()).toBe(150);
    window.dispatchEvent(new CustomEvent(CHANGED, { detail: 4000 })); // anyone may dispatch on the window
    expect(textSizeOf()).toBe(150);
    stop();
  });
});
