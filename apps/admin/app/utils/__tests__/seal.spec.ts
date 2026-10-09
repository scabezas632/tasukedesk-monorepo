import { describe, expect, it } from 'vitest';
import { sealOf } from '../seal';

describe('the status seals', () => {
  it.each([
    ['NEW', 'new', '新'],
    ['OPEN', 'open', '進'],
    ['WAITING_CUSTOMER', 'waiting', '待'],
    ['ON_HOLD', 'hold', '止'],
    ['SOLVED', 'solved', '済'],
    ['CLOSED', 'closed', '閉'],
  ] as const)('stamps %s with the %s tone and the kanji %s', (category, tone, kanji) => {
    expect(sealOf(category)).toEqual({ tone, kanji });
  });

  it('gives every category its own kanji and its own tone', () => {
    const seals = (['NEW', 'OPEN', 'WAITING_CUSTOMER', 'ON_HOLD', 'SOLVED', 'CLOSED'] as const).map(sealOf);
    expect(new Set(seals.map((seal) => seal.kanji)).size).toBe(6);
    expect(new Set(seals.map((seal) => seal.tone)).size).toBe(6);
  });
});
