import { describe, expect, it } from 'vitest';
import { turnOf } from '../exam-attempt.js';

/** ADR-0170 §6: a few attempts a day. Each counts for the 24 hours after it, so nobody's time zone matters. */
describe('turnOf', () => {
  const at = new Date('2026-12-25T12:00:00.000Z');
  const ago = (hours: number, attempt: number) => ({ attempt, answeredAt: new Date(at.getTime() - hours * 3_600_000) });

  it('starts with the first attempt, and with all those of the day', () => {
    expect(turnOf([], 3, at)).toEqual({ attempt: 1, left: 3, nextAt: null });
  });

  it('counts those of the last 24 hours, and says when there is one again', () => {
    expect(turnOf([ago(1, 2), ago(5, 1)], 3, at)).toEqual({ attempt: 3, left: 1, nextAt: null });
    expect(turnOf([ago(20, 1), ago(1, 3), ago(5, 2)], 3, at)).toEqual({ attempt: 4, left: 0, nextAt: new Date('2026-12-25T16:00:00.000Z') });
    expect(turnOf([ago(1, 9), ago(5, 8), ago(24, 7)], 3, at)).toEqual({ attempt: 10, left: 1, nextAt: null });
  });

  it('follows the exam when it allows fewer than somebody already used', () => {
    expect(turnOf([ago(1, 4), ago(2, 3), ago(3, 2), ago(4, 1)], 2, at)).toEqual({ attempt: 5, left: 0, nextAt: new Date('2026-12-26T10:00:00.000Z') });
  });
});
