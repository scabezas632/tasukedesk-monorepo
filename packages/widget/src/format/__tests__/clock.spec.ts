import { expect, it } from 'vitest';
import { formatClock } from '../clock.js';

it('reads the time as minutes and seconds', () => {
  expect([0, 12, 60, 272, 1800].map(formatClock)).toEqual(['0:00', '0:12', '1:00', '4:32', '30:00']);
});
