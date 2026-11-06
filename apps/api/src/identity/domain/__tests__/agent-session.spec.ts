import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import type { DomainContext } from '../../../shared/kernel/domain-context.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { AgentSession, AGENT_SESSION_REVOKED, AGENT_SESSION_STARTED, MAX_RETIRED_HASHES, REFRESH_GRACE_SECONDS } from '../agent-session.js';
import type { AgentSessionPolicy } from '../agent-session.js';
import { InvalidAgentSessionDataError, SessionTokenRejectedError } from '../identity.errors.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';

const AGENT = '00000000-0000-7000-8000-00000000a001';
const POLICY: AgentSessionPolicy = { maxSeconds: 36_000, idleSeconds: 7_200 };
const START = new Date('2026-06-01T12:00:00.000Z');
const hash = (n: number): string => n.toString(16).padStart(64, '0');

describe('AgentSession (ADR-0040)', () => {
  const clock = new FakeClock(START);
  const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
  const ctx = (): DomainContext => contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'test' } });
  const at = (seconds: number): Date => new Date(START.getTime() + seconds * 1000);
  const opened = (): AgentSession => {
    clock.advance({ milliseconds: START.getTime() - clock.now().getTime() }); // every session opens at the start
    return open();
  };
  const open = (): AgentSession => expectOk(AgentSession.open({ agentId: AGENT, provider: 'google', subject: 'sub-1', tokenHash: hash(1) }, POLICY, ctx()));
  /** Rotates `from` -> `to` as of `seconds` after the start. */
  const rotated = (session: AgentSession, from: number, to: number, seconds: number): void => {
    clock.advance({ milliseconds: START.getTime() + seconds * 1000 - clock.now().getTime() });
    expectOk(session.rotate(hash(from), hash(to), POLICY, ctx()));
  };

  describe('the picture of the provider (ADR-0102 §2.7: kept on the session only, for "use the photo of my account")', () => {
    const withPicture = (pictureUrl: string | undefined): AgentSession =>
      expectOk(AgentSession.open({ agentId: AGENT, provider: 'google', subject: 'sub-1', tokenHash: hash(1), ...(pictureUrl === undefined ? {} : { pictureUrl }) }, POLICY, ctx()));

    it('keeps an https URL, out of the event, and keeps it across a rotation', () => {
      const session = withPicture('https://lh3.example.com/a/photo.jpg');
      expect(session.toSnapshot().pictureUrl).toBe('https://lh3.example.com/a/photo.jpg');
      expect(JSON.stringify(session.peekEvents())).not.toContain('lh3');
      expectOk(session.rotate(hash(1), hash(2), POLICY, ctx()));
      expect(session.toSnapshot().pictureUrl).toBe('https://lh3.example.com/a/photo.jpg');
    });

    it.each([
      ['an http URL', 'http://lh3.example.com/a.jpg'],
      ['a data URL', 'data:image/png;base64,AAAA'],
      ['text that is no URL', 'not a url'],
      ['a URL with credentials', 'https://user:secret@lh3.example.com/a.jpg'],
      ['a URL longer than 2048 characters', `https://lh3.example.com/${'a'.repeat(2048)}`],
    ])('drops %s and still opens the session: the picture is optional', (_, url) => {
      expect(withPicture(url).toSnapshot().pictureUrl).toBeUndefined();
    });

    it('has none when the sign-in brought none (and a session stored before it has none either)', () => {
      expect(withPicture(undefined).toSnapshot()).not.toHaveProperty('pictureUrl');
    });
  });

  it('opens with the absolute and the idle expiry counted from now, and records one event with ids only', () => {
    const session = opened();
    expect(session.toSnapshot()).toMatchObject({ agentId: AGENT, provider: 'google', subject: 'sub-1', tokenHash: hash(1), retiredHashes: [], rotatedAt: null, revokedAt: null, absoluteExpiresAt: at(36_000), idleExpiresAt: at(7_200) });
    const events = session.peekEvents();
    expect(events.map((e) => e.type)).toEqual([AGENT_SESSION_STARTED]);
    expect(events[0]?.payload).toEqual({ sessionId: session.id, agentId: AGENT, provider: 'google' });
    expect(JSON.stringify(events)).not.toMatch(/sub-1|0000000000000000000000000000000000000000000000000000000000000001/);
  });

  it.each([['agentId', { agentId: 'nope' }], ['provider', { provider: 'Not A Slug' }], ['subject', { subject: '' }], ['tokenHash', { tokenHash: 'abc' }]])('refuses invalid data: %s', (field, override) => {
    const error = expectErr(AgentSession.open({ agentId: AGENT, provider: 'google', subject: 'sub-1', tokenHash: hash(1), ...override }, POLICY, ctx()), InvalidAgentSessionDataError);
    expect(error.field).toBe(field);
  });

  describe('what a presented token is', () => {
    it('is refreshable when it is the current one', () => {
      expect(opened().verdictFor(hash(1), at(10))).toBe('REFRESHABLE');
    });

    it('is unknown when the session never issued it', () => {
      expect(opened().verdictFor(hash(9), at(10))).toBe('UNKNOWN');
    });

    it('rotates: the new token is current, the old one is retired, the idle expiry slides and the absolute one does not move', () => {
      const session = opened();
      rotated(session, 1, 2, 600);
      expect(session.toSnapshot()).toMatchObject({ tokenHash: hash(2), retiredHashes: [hash(1)], rotatedAt: at(600), idleExpiresAt: at(600 + 7_200), absoluteExpiresAt: at(36_000) });
      expect(session.verdictFor(hash(2), at(601))).toBe('REFRESHABLE');
    });

    it('refuses to rotate with a token that is not the current one, and changes nothing', () => {
      const session = opened();
      const error = expectErr(session.rotate(hash(9), hash(2), POLICY, ctx()), SessionTokenRejectedError);
      expect(error.verdict).toBe('UNKNOWN');
      expect(session.toSnapshot().tokenHash).toBe(hash(1));
    });

    it('recognizes the token retired a moment ago, only inside the grace window', () => {
      const session = opened();
      rotated(session, 1, 2, 600);
      expect(session.verdictFor(hash(1), at(600 + REFRESH_GRACE_SECONDS))).toBe('ROTATED_RECENTLY');
      expect(session.verdictFor(hash(1), at(600 + REFRESH_GRACE_SECONDS + 1))).toBe('REUSED');
    });

    it('treats a token retired two rotations ago as reuse even inside the window of the last rotation', () => {
      const session = opened();
      rotated(session, 1, 2, 600);
      rotated(session, 2, 3, 610);
      expect(session.verdictFor(hash(2), at(615))).toBe('ROTATED_RECENTLY');
      expect(session.verdictFor(hash(1), at(615))).toBe('REUSED');
    });

    it('refuses to rotate with the token retired a moment ago: that token does not rotate again, its successor is re-derived (see confirmGraceReplay)', () => {
      const session = opened();
      rotated(session, 1, 2, 600);
      const before = JSON.stringify(session.toSnapshot());
      expect(expectErr(session.rotate(hash(1), hash(3), POLICY, ctx()), SessionTokenRejectedError).verdict).toBe('ROTATED_RECENTLY');
      expect(JSON.stringify(session.toSnapshot())).toBe(before);
    });

    // R4 revised (ADR-0040, second modification): the answer of a refresh can be lost, and the caller repeats it with the token it used. Inside the grace window that repetition
    // gets the SAME successor and changes nothing: no second rotation, nothing retired.
    describe('confirmGraceReplay: the token retired a moment ago asks for its successor again', () => {
      it('is confirmed when the presented token is the one retired last, inside the window, and the current token is its successor; the session does not change', () => {
        const session = opened();
        rotated(session, 1, 2, 600);
        const before = JSON.stringify(session.toSnapshot());
        expectOk(session.confirmGraceReplay(hash(1), hash(2), at(600 + REFRESH_GRACE_SECONDS)));
        expect(JSON.stringify(session.toSnapshot())).toBe(before);
        expect(session.peekEvents().map((e) => e.type)).toEqual([AGENT_SESSION_STARTED]);
      });

      it('can be asked again and again inside the window: it is idempotent', () => {
        const session = opened();
        rotated(session, 1, 2, 600);
        for (const seconds of [601, 610, 630]) expectOk(session.confirmGraceReplay(hash(1), hash(2), at(seconds)));
        expect(session.toSnapshot()).toMatchObject({ tokenHash: hash(2), retiredHashes: [hash(1)] });
      });

      it('is refused after the window (reuse), and for a token retired before the last one, even inside it', () => {
        const session = opened();
        rotated(session, 1, 2, 600);
        rotated(session, 2, 3, 610);
        expect(expectErr(session.confirmGraceReplay(hash(2), hash(3), at(620 + REFRESH_GRACE_SECONDS)), SessionTokenRejectedError).verdict).toBe('REUSED');
        expect(expectErr(session.confirmGraceReplay(hash(1), hash(2), at(615)), SessionTokenRejectedError).verdict).toBe('REUSED');
      });

      it('is refused, changing nothing, when the current token is not the successor that was derived (the secret changed, or the token is not the one retired last)', () => {
        const session = opened();
        rotated(session, 1, 2, 600);
        expect(expectErr(session.confirmGraceReplay(hash(1), hash(9), at(601)), SessionTokenRejectedError).verdict).toBe('SUCCESSOR_MISMATCH');
        expect(session.toSnapshot().tokenHash).toBe(hash(2));
      });

      it('is refused for the current token, which rotates instead, and for a token the session never issued', () => {
        const session = opened();
        rotated(session, 1, 2, 600);
        expect(expectErr(session.confirmGraceReplay(hash(2), hash(3), at(601)), SessionTokenRejectedError).verdict).toBe('REFRESHABLE');
        expect(expectErr(session.confirmGraceReplay(hash(9), hash(2), at(601)), SessionTokenRejectedError).verdict).toBe('UNKNOWN');
      });

      it('is refused once the session is revoked or expired', () => {
        const session = opened();
        rotated(session, 1, 2, 600);
        session.revoke('LOGOUT', ctx());
        expect(expectErr(session.confirmGraceReplay(hash(1), hash(2), at(601)), SessionTokenRejectedError).verdict).toBe('REVOKED');
      });
    });

    it('keeps the last retired hashes only: older ones are unknown', () => {
      const session = opened();
      for (let n = 1; n <= MAX_RETIRED_HASHES + 2; n += 1) rotated(session, n, n + 1, n);
      expect(session.toSnapshot().retiredHashes).toHaveLength(MAX_RETIRED_HASHES);
      const last = MAX_RETIRED_HASHES + 2;
      expect(session.verdictFor(hash(1), at(last + 60))).toBe('UNKNOWN');
      expect(session.verdictFor(hash(3), at(last + 60))).toBe('REUSED');
    });
  });

  describe('expiry', () => {
    it('expires when the idle time passed without a refresh', () => {
      const session = opened();
      expect(session.verdictFor(hash(1), at(7_199))).toBe('REFRESHABLE');
      expect(session.verdictFor(hash(1), at(7_200))).toBe('EXPIRED');
    });

    it('expires at the absolute cap however recently it was refreshed', () => {
      const session = opened();
      for (let n = 1; n <= 10; n += 1) rotated(session, n, n + 1, n * 3_500); // the last one at 35_000 s
      rotated(session, 11, 12, 35_900);
      expect(session.verdictFor(hash(12), at(35_999))).toBe('REFRESHABLE');
      expect(session.verdictFor(hash(12), at(36_000))).toBe('EXPIRED');
    });

    it('refuses to rotate an expired session', () => {
      const session = opened();
      clock.advance({ seconds: 7_200 });
      expect(expectErr(session.rotate(hash(1), hash(2), POLICY, ctx()), SessionTokenRejectedError).verdict).toBe('EXPIRED');
    });
  });

  describe('revocation', () => {
    it('revokes with a reason and records one event: ids and the reason', () => {
      const session = opened();
      session.acknowledgeEvents(session.peekEvents());
      expectOk(session.revoke('REUSE_DETECTED', ctx()));
      expect(session.toSnapshot()).toMatchObject({ revokedReason: 'REUSE_DETECTED' });
      expect(session.toSnapshot().revokedAt).not.toBeNull();
      const events = session.peekEvents();
      expect(events.map((e) => e.type)).toEqual([AGENT_SESSION_REVOKED]);
      expect(events[0]?.payload).toEqual({ sessionId: session.id, agentId: AGENT, reason: 'REUSE_DETECTED' });
    });

    it('is idempotent: a second revocation changes nothing and records nothing', () => {
      const session = opened();
      expectOk(session.revoke('LOGOUT', ctx()));
      session.acknowledgeEvents(session.peekEvents());
      expectOk(session.revoke('REUSE_DETECTED', ctx()));
      expect(session.toSnapshot().revokedReason).toBe('LOGOUT');
      expect(session.peekEvents()).toEqual([]);
    });

    it('refuses every token afterwards, the current one included, and refuses to rotate', () => {
      const session = opened();
      expectOk(session.revoke('LOGOUT', ctx()));
      expect(session.verdictFor(hash(1), at(1))).toBe('REVOKED');
      expect(expectErr(session.rotate(hash(1), hash(2), POLICY, ctx()), SessionTokenRejectedError).verdict).toBe('REVOKED');
    });
  });
});
