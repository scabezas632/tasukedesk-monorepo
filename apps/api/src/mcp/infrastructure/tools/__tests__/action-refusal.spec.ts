import { describe, expect, it } from 'vitest';
import { actionRateLimitedText, actionRefusalOutcome } from '../action-refusal.js';
import { GET_TICKET_NOT_FOUND_TEXT } from '../get-ticket.tool.js';

/** ADR-0156 §10: the refusals every write tool shares, with fixed texts that name nothing about the window or the count. */
describe('actionRateLimitedText', () => {
  it.each([
    [0, 1, 'minute'],
    [1, 1, 'minute'],
    [60, 1, 'minute'],
    [61, 2, 'minutes'],
    [600, 10, 'minutes'],
    [3599, 60, 'minutes'],
  ])('says to try again in whole minutes, at least one: %s seconds is %s %s', (seconds, minutes, unit) => {
    expect(actionRateLimitedText(seconds)).toBe(`You have reached the limit of changes per hour for your account. Try again in ${minutes} ${unit}.`);
  });
});

describe('actionRefusalOutcome', () => {
  it('maps each refusal to its reason and fixed text', () => {
    expect(actionRefusalOutcome({ kind: 'not_found' }, 'cannot')).toEqual({ kind: 'refused', reason: 'not_found', text: GET_TICKET_NOT_FOUND_TEXT });
    expect(actionRefusalOutcome({ kind: 'rate_limited', retryAfterSeconds: 120 }, 'cannot')).toEqual({ kind: 'refused', reason: 'rate_limited', text: actionRateLimitedText(120) });
    expect(actionRefusalOutcome({ kind: 'unavailable' }, 'cannot')).toEqual({ kind: 'refused', reason: 'unavailable', text: 'cannot' });
  });
});
