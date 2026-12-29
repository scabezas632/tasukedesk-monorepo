/** `RIFF`, the size of the file, `WEBP`, `VP8X`, the size of what follows, and then what it has: this bit says that it moves. */
const HEADER = 21;
const MOVES = 0x02;

/** Whether an image of an article moves (ADR-0179 §9). The API keeps all of them as WebP, which says it in its first bytes. Whoever shows one that does offers to pause it, and starts with it still for whoever asked for less motion. */
export async function isAnimatedWebp(image: Blob): Promise<boolean> {
  const header = new Uint8Array(await image.slice(0, HEADER).arrayBuffer());
  const wordAt = (at: number): string => String.fromCharCode(...header.slice(at, at + 4));
  return header.length === HEADER && wordAt(0) === 'RIFF' && wordAt(8) === 'WEBP' && wordAt(12) === 'VP8X' && ((header[HEADER - 1] ?? 0) & MOVES) !== 0;
}
