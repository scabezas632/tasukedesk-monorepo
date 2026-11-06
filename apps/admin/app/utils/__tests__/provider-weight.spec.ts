import { describe, expect, it } from 'vitest';
import { providerWeight } from '../provider-weight';

describe('providerWeight', () => {
  it('makes a single provider the action fill', () => {
    expect(providerWeight(1)).toBe('action');
  });

  it.each([2, 3, 10])('makes every provider secondary when there are %i', (count) => {
    expect(providerWeight(count)).toBe('secondary');
  });

  it('makes them secondary while the list is not known or empty', () => {
    expect(providerWeight(undefined)).toBe('secondary');
    expect(providerWeight(0)).toBe('secondary');
  });
});
