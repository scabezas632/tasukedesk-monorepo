import { randomBytes } from 'node:crypto';

/** A source of numbers in [0, 1). Injected everywhere data is generated, so a test can fix it. */
export type Random = () => number;

/** mulberry32: small, fast and good enough for dummy data. */
export function seededRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A fresh source for a real run. */
export const freshRandom = (): Random => seededRandom(randomBytes(4).readUInt32LE(0));

export function pick<T>(items: readonly T[], random: Random): T {
  const item = items[Math.floor(random() * items.length)];
  if (item === undefined) throw new Error('pick from an empty list');
  return item;
}

/** Items in a new random order (Fisher-Yates). */
export function shuffled<T>(items: readonly T[], random: Random): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    const a = result[i] as T;
    result[i] = result[j] as T;
    result[j] = a;
  }
  return result;
}

const ALPHANUMERIC = 'abcdefghijklmnopqrstuvwxyz0123456789';
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';

/** The short tag that makes the names of one run different from those of the next one: lower-case letters and digits. */
export function runTag(random: Random, length = 4): string {
  return Array.from({ length }, () => ALPHANUMERIC[Math.floor(random() * ALPHANUMERIC.length)]).join('');
}

/** Random capital letters (a product prefix is 2 to 5 of them). */
export function capitals(random: Random, length: number): string {
  return Array.from({ length }, () => (LETTERS[Math.floor(random() * LETTERS.length)] as string).toUpperCase()).join('');
}
