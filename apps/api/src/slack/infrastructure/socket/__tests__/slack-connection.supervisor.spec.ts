import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeAppLogger } from '../../../../../test/fakes/fake-app-logger.js';
import { FakeClock } from '../../../../../test/fakes/fake-clock.js';
import type { SlackTokens } from '../../../application/ports/slack-app.js';
import type { SlackEnvelope, SlackEnvelopeSink } from '../../../application/ports/slack-envelope.js';
import { SlackConnectionSupervisor } from '../slack-connection.supervisor.js';
import type { ConnectionLease, SlackSocketOpener, SlackSocketHandle } from '../slack-connection.supervisor.js';

const NOW = new Date('2026-10-13T12:00:00.000Z');
const TOKENS: SlackTokens = { botToken: 'xoxb-1', appToken: 'xapp-1' };

/** A lease of one document, shared by several supervisors in one test: the holder until it expires. */
class SharedLease implements ConnectionLease {
  holder: string | undefined;
  expiresAt = 0;
  acquisitions: Array<{ holder: string; ttlMs: number }> = [];
  constructor(private readonly clock: FakeClock) {}
  acquire(holder: string, now: Date, ttlMs: number): Promise<boolean> {
    this.acquisitions.push({ holder, ttlMs });
    if (this.holder !== undefined && this.holder !== holder && this.expiresAt > now.getTime()) return Promise.resolve(false);
    this.holder = holder;
    this.expiresAt = now.getTime() + ttlMs;
    return Promise.resolve(true);
  }
  release(holder: string): Promise<void> {
    if (this.holder === holder) this.holder = undefined;
    return Promise.resolve();
  }
  /** Another replica took it (this one's lease expired meanwhile). */
  stealBy(holder: string): void {
    this.holder = holder;
    this.expiresAt = this.clock.now().getTime() + 60_000;
  }
}

class FakeOpener implements SlackSocketOpener {
  readonly open: Array<{ appToken: string; closed: boolean }> = [];
  failNext = false;
  /** The next connect hangs until the test settles it (Slack keeps retrying `apps.connections.open` while the network is down). */
  hangNext = false;
  settleHung: () => void = () => undefined;
  sink: SlackEnvelopeSink | undefined;
  connect(appToken: string, sink: SlackEnvelopeSink): Promise<SlackSocketHandle> {
    if (this.hangNext) {
      this.hangNext = false;
      const socket = { appToken, closed: false };
      return new Promise((resolve) => {
        this.settleHung = () => {
          this.open.push(socket);
          resolve({ close: () => Promise.resolve(void (socket.closed = true)) });
        };
      });
    }
    if (this.failNext) {
      this.failNext = false;
      return Promise.reject(new Error('refused'));
    }
    this.sink = sink;
    const socket = { appToken, closed: false };
    this.open.push(socket);
    return Promise.resolve({ close: () => Promise.resolve(void (socket.closed = true)) });
  }
  live(): string[] {
    return this.open.filter((socket) => !socket.closed).map((socket) => socket.appToken);
  }
}

class RecordingSink implements SlackEnvelopeSink {
  readonly accepted: SlackEnvelope[] = [];
  accept(envelope: SlackEnvelope): Promise<undefined> {
    this.accepted.push(envelope);
    return Promise.resolve(undefined);
  }
}

/** ADR-0054 §4: one Socket Mode connection per installation, held by the replica that holds a Mongo lease of 60 s renewed every 20 s. */
describe('the Slack connection supervisor', () => {
  let clock: FakeClock;
  let lease: SharedLease;
  let opener: FakeOpener;
  let tokens: SlackTokens | undefined;
  let logger: FakeAppLogger;
  const supervisor = (holderId: string) => new SlackConnectionSupervisor({ tokens: () => tokens }, lease, opener, new RecordingSink(), clock, logger, { holderId });

  beforeEach(() => {
    clock = new FakeClock(NOW);
    lease = new SharedLease(clock);
    opener = new FakeOpener();
    tokens = TOKENS;
    logger = new FakeAppLogger();
  });

  it('does not compete for the lease without tokens: the installation runs without Slack (ADR-0037)', async () => {
    tokens = undefined;

    await supervisor('a').tick();

    expect(lease.acquisitions).toEqual([]);
    expect(opener.open).toEqual([]);
  });

  it('opens the connection with the app-level token once it holds a 60 s lease, and only renews it after', async () => {
    const replica = supervisor('a');

    await replica.tick();
    clock.advance({ seconds: 20 });
    await replica.tick();

    expect(lease.acquisitions).toEqual([{ holder: 'a', ttlMs: 60_000 }, { holder: 'a', ttlMs: 60_000 }]);
    expect(opener.live()).toEqual(['xapp-1']);
    expect(opener.open).toHaveLength(1);
  });

  it('keeps a single connection among replicas: the one without the lease never connects, and takes over when the holder stops', async () => {
    const a = supervisor('a');
    const b = supervisor('b');

    await a.tick();
    await b.tick();
    expect(opener.live()).toEqual(['xapp-1']);

    await a.stop();
    await b.tick();
    expect(lease.holder).toBe('b');
    expect(opener.live()).toEqual(['xapp-1']);
    expect(opener.open).toHaveLength(2);
  });

  it('closes its connection when it finds the lease lost to another replica', async () => {
    const replica = supervisor('a');
    await replica.tick();

    lease.stealBy('b');
    await replica.tick();

    expect(opener.live()).toEqual([]);
  });

  it('closes and releases when the tokens are removed, and reconnects with new tokens when they change', async () => {
    const replica = supervisor('a');
    await replica.tick();

    tokens = { botToken: 'xoxb-2', appToken: 'xapp-2' };
    await replica.tick();
    expect(opener.live()).toEqual(['xapp-2']);

    tokens = undefined;
    await replica.tick();
    expect(opener.live()).toEqual([]);
    expect(lease.holder).toBeUndefined();
  });

  it('keeps the lease and tries again on the next renewal when Slack refuses the connection, logging a code only', async () => {
    const replica = supervisor('a');
    opener.failNext = true;

    await replica.tick();
    expect(opener.live()).toEqual([]);
    expect(logger.warnings).toEqual([{ event: 'slack_socket_connect_failed', fields: { error: 'Error' } }]);

    await replica.tick();
    expect(opener.live()).toEqual(['xapp-1']);
    expect(JSON.stringify(logger.lines())).not.toContain('xapp');
  });

  it('hands every envelope to the sink of the connection (SP-19 translates them; SP-18 only acknowledges)', async () => {
    const sink = new RecordingSink();
    const replica = new SlackConnectionSupervisor({ tokens: () => tokens }, lease, opener, sink, clock, logger, { holderId: 'a' });
    await replica.tick();

    await opener.sink?.accept({ envelopeId: 'env-1', type: 'events_api', eventId: 'Ev1', payload: {} });

    expect(sink.accepted.map((envelope) => envelope.envelopeId)).toEqual(['env-1']);
  });

  it('closes its connection and frees the lease on shutdown', async () => {
    const replica = supervisor('a');
    await replica.tick();

    await replica.stop();
    await replica.tick();

    expect(opener.live()).toEqual([]);
    expect(lease.holder).toBeUndefined();
  });

  describe('when something it waits on does not answer', () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    it('gives up a connect that never settles after connectTimeoutMs, keeps renewing the lease, and closes the late connection', async () => {
      vi.useFakeTimers();
      const one = new SlackConnectionSupervisor({ tokens: () => tokens }, lease, opener, new RecordingSink(), clock, logger, { holderId: 'replica-1', connectTimeoutMs: 30_000 });
      opener.hangNext = true;

      const first = one.tick();
      await vi.advanceTimersByTimeAsync(30_000);
      await first;
      expect(logger.warnings).toEqual([{ event: 'slack_socket_connect_failed', fields: { error: 'TimeoutError' } }]);

      opener.settleHung();
      await vi.advanceTimersByTimeAsync(0);
      expect(opener.live()).toEqual([]);

      clock.advance({ seconds: 20 });
      await one.tick();
      expect(lease.acquisitions).toHaveLength(2);
      expect(opener.live()).toEqual(['xapp-1']);
    });

    it('logs a lease that cannot be read without a token, and recovers on the next tick', async () => {
      const one = supervisor('replica-1');
      const acquire = vi.spyOn(lease, 'acquire').mockRejectedValueOnce(new Error('mongo down'));

      await one.tick();
      expect(logger.warnings).toEqual([{ event: 'slack_socket_supervision_failed', fields: { error: 'Error' } }]);
      expect(JSON.stringify(logger.lines())).not.toContain('xapp');

      await one.tick();
      expect(acquire).toHaveBeenCalledTimes(2);
      expect(opener.live()).toEqual(['xapp-1']);
    });
  });
});
