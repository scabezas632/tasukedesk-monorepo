/**
 * ADR-0102 §2.1, §2.2, §2.8: the square crop of an avatar, done in the browser and sent already cropped; the API checks and re-encodes it again, so these checks only spare
 * a pointless upload. The crop is a square of the image (its centre and its side, in the image's pixels) that the agent moves and zooms with the pointer or the keyboard.
 */

/** The types the API takes, by their bytes (ADR-0049 §3); the browser's `type` is only a first guess. */
export const AVATAR_TYPES: readonly string[] = ['image/png', 'image/jpeg', 'image/webp'];
/** The largest file the agent may pick, before the crop. */
export const MAX_SOURCE_BYTES = 5 * 1024 * 1024;
/** The smallest side the API takes, so the crop never zooms past it. */
export const MIN_SIDE = 128;
/** The side of the square the browser sends: enough for the 256 px the API keeps, well under its 1 MB. */
export const MAX_OUTPUT_SIDE = 512;

export type AvatarRefusal = 'UNSUPPORTED_AVATAR_TYPE' | 'AVATAR_TOO_LARGE' | 'INVALID_AVATAR_IMAGE';

export interface Dimensions {
  readonly width: number;
  readonly height: number;
}

export interface Crop {
  readonly cx: number;
  readonly cy: number;
  readonly side: number;
}

/** What a key does on the crop: move the image (a share of the frame, positive is right or down), zoom by a factor, or confirm. */
export type CropAction = { readonly kind: 'move'; readonly x: number; readonly y: number } | { readonly kind: 'zoom'; readonly factor: number } | { readonly kind: 'confirm' };

const STEP = 0.05;
const BIG_STEP = 0.2;
const ZOOM_STEP = 1.1;

const clamp = (value: number, min: number, max: number): number => Math.min(Math.max(value, min), max);
const shortSide = (image: Dimensions): number => Math.min(image.width, image.height);

function contained(crop: Crop, image: Dimensions): Crop {
  const side = clamp(crop.side, Math.min(MIN_SIDE, shortSide(image)), shortSide(image));
  const half = side / 2;
  return { side, cx: clamp(crop.cx, half, image.width - half), cy: clamp(crop.cy, half, image.height - half) };
}

/** The first crop: the whole short side, centred. */
export const cropOf = (image: Dimensions): Crop => ({ cx: image.width / 2, cy: image.height / 2, side: shortSide(image) });

/** Moves the image under the frame by a share of the frame's side; the frame never leaves the image. */
export const moveCrop = (crop: Crop, image: Dimensions, by: { readonly x: number; readonly y: number }): Crop =>
  contained({ ...crop, cx: crop.cx - by.x * crop.side, cy: crop.cy - by.y * crop.side }, image);

/** Zooms around the centre of the frame: in (factor > 1) down to `MIN_SIDE`, out up to the whole short side. */
export const zoomCrop = (crop: Crop, image: Dimensions, factor: number): Crop => contained({ ...crop, side: crop.side / factor }, image);

/** How far in the crop is, from 1 (the whole short side) up. */
export const zoomOf = (crop: Crop, image: Dimensions): number => shortSide(image) / crop.side;

/** The square to cut from the image, in its pixels. */
export const sourceRect = (crop: Crop, image: Dimensions): { readonly x: number; readonly y: number; readonly side: number } => {
  const inside = contained(crop, image);
  return { x: inside.cx - inside.side / 2, y: inside.cy - inside.side / 2, side: inside.side };
};

/** The side of the square that is sent: at most `MAX_OUTPUT_SIDE`, never less than `MIN_SIDE`. */
export const outputSide = (rect: { readonly side: number }): number => clamp(Math.floor(rect.side), MIN_SIDE, MAX_OUTPUT_SIDE);

/** ADR-0102 §2.8: the arrows move the image (with Shift, a larger step), `+` and `-` zoom, Enter confirms. Any other key is left to the browser. */
export function cropAction(key: string, shift: boolean): CropAction | undefined {
  const step = shift ? BIG_STEP : STEP;
  switch (key) {
    case 'ArrowLeft':
      return { kind: 'move', x: -step, y: 0 };
    case 'ArrowRight':
      return { kind: 'move', x: step, y: 0 };
    case 'ArrowUp':
      return { kind: 'move', x: 0, y: -step };
    case 'ArrowDown':
      return { kind: 'move', x: 0, y: step };
    case '+':
    case '=':
      return { kind: 'zoom', factor: ZOOM_STEP };
    case '-':
    case '_':
      return { kind: 'zoom', factor: 1 / ZOOM_STEP };
    case 'Enter':
      return { kind: 'confirm' };
    default:
      return undefined;
  }
}

/** The file the agent picked, before it is read: a type the API takes and at most 5 MB. */
export function precheckFile(file: { readonly type: string; readonly size: number }): AvatarRefusal | undefined {
  if (!AVATAR_TYPES.includes(file.type)) return 'UNSUPPORTED_AVATAR_TYPE';
  if (file.size > MAX_SOURCE_BYTES) return 'AVATAR_TOO_LARGE';
  return undefined;
}

/** The image once decoded: at least 128 px on each side. */
export const precheckImage = (image: Dimensions): AvatarRefusal | undefined => (image.width < MIN_SIDE || image.height < MIN_SIDE ? 'INVALID_AVATAR_IMAGE' : undefined);
