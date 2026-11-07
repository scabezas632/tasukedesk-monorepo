import { describe, expect, it } from 'vitest';
import { cropAction, cropOf, MIN_SIDE, moveCrop, outputSide, precheckFile, precheckImage, sourceRect, zoomCrop } from '../avatar-crop';

const WIDE = { width: 1200, height: 800 };

describe('the square crop of an avatar (ADR-0102 §2.1)', () => {
  it('starts on the whole short side, centred', () => {
    const crop = cropOf(WIDE);
    expect(sourceRect(crop, WIDE)).toEqual({ x: 200, y: 0, side: 800 });
  });

  it('moves the image under the frame (a positive step moves it right or down) and never past its edge', () => {
    const start = cropOf(WIDE);
    expect(sourceRect(moveCrop(start, WIDE, { x: -0.1, y: 0 }), WIDE)).toEqual({ x: 280, y: 0, side: 800 });
    expect(sourceRect(moveCrop(start, WIDE, { x: 1, y: 1 }), WIDE)).toEqual({ x: 0, y: 0, side: 800 });
    expect(sourceRect(moveCrop(start, WIDE, { x: -1, y: -1 }), WIDE)).toEqual({ x: 400, y: 0, side: 800 });
  });

  it('zooms around the centre between the whole short side and the smallest side the API takes', () => {
    const zoomed = zoomCrop(cropOf(WIDE), WIDE, 2);
    expect(sourceRect(zoomed, WIDE)).toEqual({ x: 400, y: 200, side: 400 });
    expect(sourceRect(zoomCrop(zoomed, WIDE, 0.1), WIDE)).toEqual({ x: 200, y: 0, side: 800 });
    expect(sourceRect(zoomCrop(cropOf(WIDE), WIDE, 100), WIDE).side).toBe(MIN_SIDE);
  });

  it('keeps the frame inside the image after zooming out near an edge', () => {
    const atEdge = moveCrop(zoomCrop(cropOf(WIDE), WIDE, 4), WIDE, { x: 10, y: 10 });
    const back = zoomCrop(atEdge, WIDE, 0.25);
    expect(sourceRect(back, WIDE)).toEqual({ x: 0, y: 0, side: 800 });
  });

  it.each([
    ['ArrowLeft', false, { kind: 'move', x: -0.05, y: 0 }],
    ['ArrowRight', false, { kind: 'move', x: 0.05, y: 0 }],
    ['ArrowUp', false, { kind: 'move', x: 0, y: -0.05 }],
    ['ArrowDown', true, { kind: 'move', x: 0, y: 0.2 }],
    ['+', false, { kind: 'zoom', factor: 1.1 }],
    ['=', false, { kind: 'zoom', factor: 1.1 }],
    ['-', false, { kind: 'zoom', factor: 1 / 1.1 }],
    ['Enter', false, { kind: 'confirm' }],
    ['Tab', false, undefined],
    ['a', false, undefined],
  ] as const)('reads %s (shift %s) as %j', (key, shift, action) => {
    expect(cropAction(key, shift)).toEqual(action);
  });

  it('sends a square of at most 512 px and never less than the smallest side the API takes', () => {
    expect(outputSide({ side: 3000 })).toBe(512);
    expect(outputSide({ side: 300.4 })).toBe(300);
    expect(outputSide({ side: 128 })).toBe(128);
  });
});

describe('the checks before an upload (the server stays the authority)', () => {
  const file = (type: string, size: number) => ({ type, size });

  it.each(['image/png', 'image/jpeg', 'image/webp'])('takes %s up to 5 MB', (type) => {
    expect(precheckFile(file(type, 5 * 1024 * 1024))).toBeUndefined();
  });

  it.each(['image/svg+xml', 'image/gif', 'image/heic', '', 'application/pdf'])('refuses %s as a type it does not take', (type) => {
    expect(precheckFile(file(type, 10))).toBe('UNSUPPORTED_AVATAR_TYPE');
  });

  it('refuses a file over 5 MB before the crop', () => {
    expect(precheckFile(file('image/png', 5 * 1024 * 1024 + 1))).toBe('AVATAR_TOO_LARGE');
  });

  it('refuses an image smaller than 128 px on a side, and one it could not decode', () => {
    expect(precheckImage({ width: 127, height: 400 })).toBe('INVALID_AVATAR_IMAGE');
    expect(precheckImage({ width: 0, height: 0 })).toBe('INVALID_AVATAR_IMAGE');
    expect(precheckImage({ width: 128, height: 128 })).toBeUndefined();
  });
});
