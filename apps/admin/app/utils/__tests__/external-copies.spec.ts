import { describe, expect, it } from 'vitest';
import { outside } from '../../components/privacy/__tests__/privacy-fixtures';
import { byHand, isTriedAgain, placeWords, reasonWords } from '../external-copies';

/** The key with what it is given, which is all these functions decide. */
const t = (key: string, named: Record<string, unknown>): string => [key, ...Object.values(named)].join(' | ');

describe('the words of the copies outside (ADR-0191 §7)', () => {
  it.each([
    ['PEOPLE_WROTE', true],
    ['DISCONNECTED', true],
    ['NOT_ALLOWED', true],
    ['FAILED', true],
    ['NOT_KNOWN', false],
    ['SOMEBODY_ELSES', false],
    [null, false],
  ] as const)('tries %s again: %s', (reason, again) => {
    expect(isTriedAgain(reason)).toBe(again);
  });

  it('says the reason with the name of the destination, and that somebody said so when there is none', () => {
    expect(reasonWords('DISCONNECTED', 'GMAIL', t)).toBe('privacy.external.reasons.DISCONNECTED | privacy.external.destinations.GMAIL');
    expect(reasonWords(null, 'SLACK', t)).toBe('privacy.external.reasons.SAID | privacy.external.destinations.SLACK');
  });

  it('says where a copy is: its place, the direct messages of Slack, or only its ticket', () => {
    expect(placeWords(outside(), 'SLACK', t)).toBe('privacy.external.place | IBU-2 | #soporte');
    expect(placeWords(outside({ place: null, url: null }), 'SLACK', t)).toBe('privacy.external.directMessages | IBU-2');
    expect(placeWords(outside({ place: null }), 'SLACK', t)).toBe('IBU-2');
    expect(placeWords(outside({ place: null, url: null }), 'GMAIL', t)).toBe('IBU-2');
  });

  it('puts together by the reason only what is for a person', () => {
    const [first, second, third] = [outside(), outside({ reason: 'FAILED' }), outside({ ticketId: 't3' })];
    const copies = [outside({ state: 'REMOVED', reason: null }), first, second, outside({ state: 'PENDING', reason: null }), third];
    expect(byHand(copies)).toEqual([{ reason: 'DISCONNECTED', copies: [first, third] }, { reason: 'FAILED', copies: [second] }]);
  });
});
