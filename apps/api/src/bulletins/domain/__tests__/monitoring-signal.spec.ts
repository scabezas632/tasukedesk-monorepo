import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { oversizedSignal, plainText, receivedSignal, signalKindOf } from '../monitoring-signal.js';
import type { MonitoringSignal, SignalContent } from '../monitoring-signal.js';

const CONNECTION = '019a0000-0000-7000-8000-0000000000c1';
const clock = new FakeClock();
const ctx = new DefaultDomainContextFactory(clock, new FakeIdGenerator()).create({ actor: { type: 'INTEGRATION', tenantId: TEST_TENANT_ID, integration: 'MONITORING', connectionId: CONNECTION } });
const content = (over: Partial<SignalContent> = {}): SignalContent => ({ alert: { hash: 'a1'.repeat(32), shown: 'issue-1' }, word: 'ACTIVATED', services: ['invoices-api'], ...over });

describe('a signal of a monitoring tool (ADR-0173 §6)', () => {
  // The words of its table, and those of Alertmanager and Grafana for a group.
  it.each([
    ['FIRED', ['fired', 'firing', 'ACTIVATED', 'Triggered', 'Re-Triggered']],
    ['RECOVERED', ['recovered', 'Recovered', 'resolved', 'CLOSED']],
    [undefined, ['CREATED', 'No Data', 'Warn', 'firing now', '']],
  ])('says %s with the words %j', (kind, words) => {
    expect(words.map((word) => signalKindOf(word))).toEqual(words.map(() => kind));
  });

  it.each<[string, SignalContent | undefined, Partial<MonitoringSignal>]>([
    ['one that fired', content(), { kind: 'FIRED', ignored: null }],
    ['one that recovered', content({ word: 'CLOSED' }), { kind: 'RECOVERED', ignored: null }],
    ['one that recovered without a service, which its alert already said', content({ word: 'CLOSED', services: [] }), { kind: 'RECOVERED', ignored: null }],
    ['one that fired without saying what fails', content({ services: [] }), { kind: 'FIRED', ignored: 'NO_SERVICE' }],
    ['an unknown word, whatever its services', content({ word: 'CREATED', services: [] }), { kind: null, ignored: 'UNKNOWN_WORD' }],
    ['a message that nobody could read', undefined, { kind: null, ignored: 'UNREADABLE', content: null }],
  ])('takes or ignores %s', (_, said, expected) => {
    expect(receivedSignal(CONNECTION, said, ctx)).toMatchObject({ connectionId: CONNECTION, receivedAt: clock.now(), content: said ?? null, ...expected });
  });

  it('keeps that a message arrived although it was too large to read', () => {
    expect(oversizedSignal(CONNECTION, ctx)).toMatchObject({ connectionId: CONNECTION, receivedAt: clock.now(), content: null, kind: null, ignored: 'TOO_LARGE' });
  });

  it('reads a name in one line and one form, cut by characters', () => {
    expect(['  a\n\tb\u0000 ', 'cafe\u0301', '😀😀😀😀', 'ab  c'].map((raw) => plainText(raw, 3))).toEqual(['a b', 'caf', '😀😀😀', 'ab']);
    expect(plainText('cafe\u0301', 4)).toBe('café');
  });

  // Putting a long run of accents in one form takes seconds, so only the beginning is read: the four code points that a character may take, for each one that is shown.
  it('reads only the beginning of a text', () => {
    expect(plainText(`a${' '.repeat(12)}b`, 3)).toBe('a');
    expect(plainText('\u1f82'.normalize('NFD').repeat(4), 3)).toBe('\u1f82'.repeat(3));
    expect(plainText(`a${' '.repeat(10)}${'😀'.repeat(9)}`, 3)).toBe('a 😀');
  });
});
