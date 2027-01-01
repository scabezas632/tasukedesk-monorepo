/** Of a whole name, in characters; and in bytes, which is what file systems limit (255). */
const CHARACTERS = 120;
const BYTES = 240;

const fits = (name: string): boolean => [...name].length <= CHARACTERS && Buffer.byteLength(name) <= BYTES;

/**
 * `NN-<name>`, safe to extract anywhere: no separator, control or bidi character, no `..`, and the number in front keeps it from being a name Windows reserves and from
 * colliding with another one, whatever its case.
 */
export function attachmentName(position: number, name: string, fallback: string): string {
  const safe = name
    .normalize('NFC')
    .replace(/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/gu, '')
    .replace(/[/\\:*?"<>|]/g, '_')
    .replace(/\.{2,}/g, '.')
    .replace(/[. ]+$/, '')
    .trim();
  const kept = safe === '' ? fallback : safe;
  const extension = /\.[^. ]{1,16}$/u.exec(kept)?.[0] ?? '';
  const stem = [...kept.slice(0, kept.length - extension.length)];
  const prefix = `${String(position).padStart(2, '0')}-`;
  while (stem.length > 0 && !fits(prefix + stem.join('') + extension)) stem.pop();
  return prefix + stem.join('') + extension;
}
