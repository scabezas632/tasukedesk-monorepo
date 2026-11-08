import { describe, expect, it } from 'vitest';
import { AGENT_HUES, agentHueOf } from '../agent-hue';

/** Random-looking UUIDv7s from a fixed seed (a linear congruential generator): the same ids on every run, so the spec never flakes. */
function sampleIds(count: number): string[] {
  let seed = 20261107;
  const next = (): number => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0);
  const hex = (value: number, width: number): string => value.toString(16).padStart(width, '0').slice(-width);
  return Array.from({ length: count }, () => `${hex(next(), 8)}-${hex(next(), 4)}-7${hex(next(), 3)}-${hex((next() & 0x3fff) | 0x8000, 4)}-${hex(next(), 8)}${hex(next(), 4)}`);
}

// ADR-0102 §2.6: the colour of an agent's initials comes from their id, within the palette of the system.
describe('the hue of an agent', () => {
  it('offers eight soft tints in a fixed order, none of them the indigo of what can be pressed', () => {
    expect(AGENT_HUES).toEqual(['rose', 'clay', 'sand', 'olive', 'sage', 'teal', 'sky', 'plum']);
  });

  it('is the same for the same id, every time', () => {
    const id = '019a5e2c-7b1d-7c3e-9f00-1a2b3c4d5e6f';
    expect(new Set(Array.from({ length: 5 }, () => agentHueOf(id)))).toEqual(new Set([agentHueOf(id)]));
  });

  // Pinned on purpose: a change of the hash or of the order of the hues would recolour every agent of every organization.
  it.each([
    ['019a5e2c-7b1d-7c3e-9f00-1a2b3c4d5e70', 'plum'],
    ['019a5e2c-7b1d-7c3e-9f00-1a2b3c4d5e71', 'sage'],
    ['019a5e2c-7b1d-7c3e-9f00-1a2b3c4d5e72', 'teal'],
    ['019a5e2c-7b1d-7c3e-9f00-1a2b3c4d5e73', 'sand'],
    ['019a5e2c-7b1d-7c3e-9f00-1a2b3c4d5e74', 'olive'],
    ['019a5e2c-7b1d-7c3e-9f00-1a2b3c4d5e75', 'rose'],
    ['019a5e2c-7b1d-7c3e-9f00-1a2b3c4d5e76', 'clay'],
    ['019a5e2c-7b1d-7c3e-9f00-1a2b3c4d5e77', 'sky'],
    ['00000000-0000-7000-8000-0000000000e1', 'rose'],
    ['me', 'plum'],
  ] as const)('keeps %s in %s', (id, hue) => {
    expect(agentHueOf(id)).toBe(hue);
  });

  it('reaches every hue over a sample of agent ids', () => {
    const reached = new Set(sampleIds(64).map(agentHueOf));
    expect([...reached].sort()).toEqual([...AGENT_HUES].sort());
  });

  it('gives an empty id a hue of the palette all the same', () => {
    expect(AGENT_HUES).toContain(agentHueOf(''));
  });
});
