import { isAnimatedWebp } from '@tasuke/sdk';
import { css, html } from 'lit';
import type { TemplateResult } from 'lit';
import { pause, play } from './icons.js';
import type { TasukeElement } from './tasuke-element.js';

/** An image of an article, as object URLs. One that moves has its first frame too. */
export interface ShownImage {
  readonly url: string;
  readonly still?: string;
}

/** The first frame of an image, drawn by the browser: `null` where it cannot. */
async function firstFrameOf(image: Blob): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(image);
    const canvas = Object.assign(document.createElement('canvas'), { width: bitmap.width, height: bitmap.height });
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0);
    bitmap.close();
    return await new Promise((resolve) => canvas.toBlob(resolve));
  } catch {
    return null;
  }
}

/** Whether whoever reads asked their device for less motion. */
export const wantsLessMotion = (): boolean => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/** What is shown of an image that arrived (ADR-0179 §9). One that moves and cannot be made still is not for whoever asked for less motion: its words are. */
export async function shownImageOf(image: Blob): Promise<ShownImage | undefined> {
  if (!(await isAnimatedWebp(image))) return { url: URL.createObjectURL(image) };
  const first = await firstFrameOf(image);
  if (first === null) return wantsLessMotion() ? undefined : { url: URL.createObjectURL(image) };
  return { url: URL.createObjectURL(image), still: URL.createObjectURL(first) };
}

export const releaseImage = ({ url, still }: ShownImage): void => {
  URL.revokeObjectURL(url);
  if (still !== undefined) URL.revokeObjectURL(still);
};

export const animatedImageStyles = css`
  /* The button sits on the image, at its corner: under it, it would look like one of the text. */
  .moving-image {
    position: relative;
    display: block;
    inline-size: fit-content;
    max-inline-size: 100%;
  }
  /* Its first frame goes over it, so that the words under it stay where they are; what moves is not seen through one that is transparent. */
  .moving-image > .still-image {
    position: absolute;
    inset: 0;
    inline-size: 100%;
    block-size: 100%;
    border-radius: var(--_radius-sm);
  }
  .moving-image > .inline-image:has(+ .still-image) {
    visibility: hidden;
  }
  .image-motion {
    position: absolute;
    inset-block-end: var(--_space-2);
    inset-inline-end: var(--_space-2);
    display: grid;
    place-items: center;
    width: var(--_tap);
    height: var(--_tap);
    padding: 0;
    border: 2px solid var(--_card);
    border-radius: 50%;
    background: var(--_ink);
    color: var(--_card);
    cursor: pointer;
  }
`;

/** What pauses an image that moves, and plays it again. Part `article-image-motion`. */
export const renderMotionButton = (element: TasukeElement, paused: boolean, change: () => void): TemplateResult =>
  html`<button type="button" class="image-motion" part="article-image-motion" lang=${element.language} @click=${change}>${paused ? play('') : pause('')}<span class="visually-hidden">${element.t(paused ? 'articles.playImage' : 'articles.pauseImage')}</span></button>`;
