import { isAnimatedWebp } from '@tasuke/sdk';

export const wantsLessMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The first frame of an image of an article (ADR-0179 §9), as an address to let go of: `undefined` for one that does not move, and `null` where the browser cannot draw it. */
export async function stillOf(image: Blob): Promise<string | null | undefined> {
  if (!(await isAnimatedWebp(image))) return undefined;
  try {
    const bitmap = await createImageBitmap(image);
    const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    bitmap.close();
    const frame = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve));
    return frame === null ? null : URL.createObjectURL(frame);
  } catch {
    return null;
  }
}
