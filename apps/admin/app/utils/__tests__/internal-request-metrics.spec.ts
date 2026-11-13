import { describe, expect, it } from 'vitest';
import { waitingParts } from '../internal-request-metrics';

describe('waitingParts: the time waiting on another product in the largest units that read well (ADR-0110 §6)', () => {
  it.each([
    [0, { unit: 'minutes', minutes: 0 }],
    [59, { unit: 'minutes', minutes: 0 }],
    [45 * 60, { unit: 'minutes', minutes: 45 }],
    [3 * 3600 + 5 * 60 + 30, { unit: 'hours', hours: 3, minutes: 5 }],
    [26 * 3600 + 59 * 60, { unit: 'days', days: 1, hours: 2 }],
    [10 * 86_400, { unit: 'days', days: 10, hours: 0 }],
  ] as const)('reads %s seconds as %j, rounding down', (seconds, parts) => {
    expect(waitingParts(seconds)).toEqual(parts);
  });
});
