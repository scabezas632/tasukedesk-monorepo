import { describe, expect, it } from 'vitest';
import { formatDuration } from '../durations';

describe('formatDuration (ADR-0114: time in status)', () => {
  it('writes whole seconds as days, hours and minutes, leaving out the units that are zero', () => {
    expect(formatDuration(90_061)).toBe('1d 1h 1m');
    expect(formatDuration(7_260)).toBe('2h 1m');
    expect(formatDuration(3_600)).toBe('1h');
    expect(formatDuration(172_800)).toBe('2d');
    expect(formatDuration(300)).toBe('5m');
  });

  it('writes zero as 0m and anything under a minute as less than one minute', () => {
    expect(formatDuration(0)).toBe('0m');
    expect(formatDuration(1)).toBe('<1m');
    expect(formatDuration(59)).toBe('<1m');
  });

  it('drops the seconds that do not fill a minute once there is a larger unit', () => {
    expect(formatDuration(3_659)).toBe('1h');
  });

  it('writes a duration nothing measured (null) as a dash', () => {
    expect(formatDuration(null)).toBe('—');
  });
});
