import { beforeEach, expect, it } from 'vitest';
import type { SlackThreads } from '../../../application/ports/slack-threads.js';

const TICKET = '00000000-0000-7000-8000-0000000000c1';
const T0 = new Date('2026-10-13T12:00:00.000Z');
const at = (seconds: number): Date => new Date(T0.getTime() + seconds * 1000);

/** The contract of `SlackThreads` (`slackThreadTs` of docs/03), run against the in-memory twin and the Mongo store. `run` executes inside the organization. */
export function slackThreadsContract(make: () => Promise<SlackThreads>, run: <T>(work: () => Promise<T>) => Promise<T> = (work) => work()): void {
  let threads: SlackThreads;
  beforeEach(async () => {
    threads = await make();
  });

  it('opens a thread once: the first claim wins, a second waits, and the ts is kept', () =>
    run(async () => {
      expect(await threads.claim(TICKET, 'C1', 'a', T0)).toEqual({ kind: 'CLAIMED' });
      expect(await threads.claim(TICKET, 'C1', 'b', at(1))).toEqual({ kind: 'BUSY' });
      expect(await threads.complete(TICKET, 'C1', 'a', '1.0001', at(2))).toBe(true);

      expect(await threads.find(TICKET, 'C1')).toBe('1.0001');
      expect(await threads.claim(TICKET, 'C1', 'b', at(3))).toEqual({ kind: 'READY', ts: '1.0001' });
    }));

  it('lets the claimant claim again, and another run take over a claim older than a minute', () =>
    run(async () => {
      await threads.claim(TICKET, 'C1', 'a', T0);
      expect(await threads.claim(TICKET, 'C1', 'a', at(5))).toEqual({ kind: 'CLAIMED' });
      expect(await threads.claim(TICKET, 'C1', 'b', at(66))).toEqual({ kind: 'CLAIMED' });
      expect(await threads.complete(TICKET, 'C1', 'a', 'late', at(67))).toBe(false);
      expect(await threads.find(TICKET, 'C1')).toBeUndefined();
    }));

  it('restarts the minute of a claim each time its claimant claims it again (a redelivered task still posting)', () =>
    run(async () => {
      await threads.claim(TICKET, 'C1', 'a', T0);
      await threads.claim(TICKET, 'C1', 'a', at(50));

      expect(await threads.claim(TICKET, 'C1', 'b', at(66))).toEqual({ kind: 'BUSY' });
      expect(await threads.claim(TICKET, 'C1', 'b', at(111))).toEqual({ kind: 'CLAIMED' });
    }));

  it('keeps a claim whose parent may have reached Slack, and tells whoever claims it next since when', () =>
    run(async () => {
      await threads.claim(TICKET, 'C1', 'a', T0);
      await threads.uncertain(TICKET, 'C1', 'a', at(1));
      await threads.abandon(TICKET, 'C1', 'b');

      expect(await threads.claim(TICKET, 'C1', 'b', at(5))).toEqual({ kind: 'BUSY' });
      expect(await threads.claim(TICKET, 'C1', 'a', at(6))).toEqual({ kind: 'CLAIMED', uncertainSince: at(1) });
      expect(await threads.claim(TICKET, 'C1', 'b', at(67))).toEqual({ kind: 'CLAIMED', uncertainSince: at(1) });
      expect(await threads.complete(TICKET, 'C1', 'b', '1.0003', at(68))).toBe(true);
      expect(await threads.find(TICKET, 'C1')).toBe('1.0003');
    }));

  it('keeps the mark of a parent posted unanswered by a run whose claim was taken over, the earliest one first', () =>
    run(async () => {
      await threads.claim(TICKET, 'C1', 'a', T0);
      expect(await threads.claim(TICKET, 'C1', 'b', at(61))).toEqual({ kind: 'CLAIMED' });
      await threads.uncertain(TICKET, 'C1', 'a', at(62));
      await threads.uncertain(TICKET, 'C1', 'b', at(70));

      expect(await threads.claim(TICKET, 'C1', 'b', at(71))).toEqual({ kind: 'CLAIMED', uncertainSince: at(62) });
    }));

  it('frees an abandoned claim, never a thread already open', () =>
    run(async () => {
      await threads.claim(TICKET, 'C1', 'a', T0);
      await threads.abandon(TICKET, 'C1', 'a');
      expect(await threads.claim(TICKET, 'C1', 'b', at(1))).toEqual({ kind: 'CLAIMED' });
      await threads.complete(TICKET, 'C1', 'b', '1.0002', at(2));
      await threads.abandon(TICKET, 'C1', 'b');
      expect(await threads.find(TICKET, 'C1')).toBe('1.0002');
    }));

  it('keeps a thread per channel (the triage thread of a classified ticket stays)', () =>
    run(async () => {
      await threads.claim(TICKET, 'CTRIAGE', 'a', T0);
      await threads.complete(TICKET, 'CTRIAGE', 'a', '1.0001', T0);
      await threads.claim(TICKET, 'CPRODUCT', 'a', at(10));
      await threads.complete(TICKET, 'CPRODUCT', 'a', '1.0002', at(10));

      expect(await threads.find(TICKET, 'CTRIAGE')).toBe('1.0001');
      expect(await threads.find(TICKET, 'CPRODUCT')).toBe('1.0002');
      expect(await threads.find('00000000-0000-7000-8000-0000000000c9', 'CPRODUCT')).toBeUndefined();
    }));

  it('finds the ticket a thread is of by its channel and ts (an agent writing in it, SP-19), never by a claim still open', () =>
    run(async () => {
      await threads.claim(TICKET, 'C1', 'a', T0);
      expect(await threads.ticketAt('C1', '1.0001')).toBeUndefined();
      await threads.complete(TICKET, 'C1', 'a', '1.0001', at(1));
      await threads.claim(TICKET, 'C2', 'a', at(2));

      expect(await threads.ticketAt('C1', '1.0001')).toBe(TICKET);
      expect(await threads.ticketAt('C2', '1.0001')).toBeUndefined();
      expect(await threads.ticketAt('C1', '1.0002')).toBeUndefined();
    }));

  // ADR-0118 §12: the parents a change of the custom field values edits: only open threads, of this ticket.
  it('lists the open threads of a ticket, one per channel, never one still being opened nor another ticket\'s', () =>
    run(async () => {
      const OTHER = '00000000-0000-7000-8000-0000000000c2';
      await threads.claim(TICKET, 'C1', 'a', T0);
      await threads.complete(TICKET, 'C1', 'a', '1.0001', at(1));
      await threads.claim(TICKET, 'G2', 'a', T0);
      await threads.complete(TICKET, 'G2', 'a', '1.0002', at(1));
      await threads.claim(TICKET, 'C3', 'b', T0);
      await threads.claim(OTHER, 'C1', 'c', T0);
      await threads.complete(OTHER, 'C1', 'c', '1.0003', at(1));

      expect([...(await threads.threadsOf(TICKET))].sort((a, b) => a.channelId.localeCompare(b.channelId))).toEqual([
        { channelId: 'C1', ts: '1.0001' },
        { channelId: 'G2', ts: '1.0002' },
      ]);
      expect(await threads.threadsOf('00000000-0000-7000-8000-0000000000c9')).toEqual([]);
    }));

  // ADR-0138 §4: the description a thread is still owed is kept with the thread, taken once, and given back when its post did not happen.
  it('keeps the description a new thread is owed until a run takes it, once, and lets a run give it back', () =>
    run(async () => {
      await threads.claim(TICKET, 'C1', 'a', T0);
      expect(await threads.takeDescription(TICKET, 'C1')).toBe(false); // an open claim owes nothing yet
      await threads.complete(TICKET, 'C1', 'a', '1.0001', at(1), { descriptionDue: true });

      expect(await threads.takeDescription(TICKET, 'C1')).toBe(true);
      expect(await threads.takeDescription(TICKET, 'C1')).toBe(false);
      await threads.restoreDescription(TICKET, 'C1');
      expect(await threads.takeDescription(TICKET, 'C1')).toBe(true);
      expect(await threads.takeDescription(TICKET, 'C1')).toBe(false);
    }));

  it('owes no description to a thread completed without one, to one that does not exist, nor to another channel\'s', () =>
    run(async () => {
      await threads.claim(TICKET, 'C1', 'a', T0);
      await threads.complete(TICKET, 'C1', 'a', '1.0001', at(1));
      await threads.claim(TICKET, 'C2', 'a', T0);
      await threads.complete(TICKET, 'C2', 'a', '1.0002', at(1), { descriptionDue: true });

      expect(await threads.takeDescription(TICKET, 'C1')).toBe(false);
      expect(await threads.takeDescription(TICKET, 'C3')).toBe(false);
      await threads.restoreDescription(TICKET, 'C1'); // giving back what was never taken owes nothing either
      expect(await threads.takeDescription(TICKET, 'C1')).toBe(false);
      expect(await threads.takeDescription(TICKET, 'C2')).toBe(true);
    }));

  // ADR-0191 §7: once the copies of a ticket are being removed, no late update opens a thread for it nor posts in one.
  it('answers REMOVED for every channel of a closed ticket, and finds none of its threads any more', () =>
    run(async () => {
      const OTHER = '00000000-0000-7000-8000-0000000000c2';
      await threads.claim(TICKET, 'C1', 'a', T0);
      await threads.complete(TICKET, 'C1', 'a', '1.0001', at(1), { descriptionDue: true });
      await threads.claim(TICKET, 'C2', 'b', T0);
      await threads.claim(OTHER, 'C1', 'c', T0);
      await threads.complete(OTHER, 'C1', 'c', '1.0002', at(1));

      await threads.close(TICKET, at(2));

      expect(await threads.claim(TICKET, 'C1', 'd', at(3))).toEqual({ kind: 'REMOVED' });
      expect(await threads.claim(TICKET, 'C9', 'd', at(3))).toEqual({ kind: 'REMOVED' });
      expect(await threads.claim(TICKET, 'C2', 'b', at(200))).toEqual({ kind: 'REMOVED' });
      expect(await threads.complete(TICKET, 'C2', 'b', '1.0009', at(4))).toBe(false);
      expect(await threads.find(TICKET, 'C1')).toBeUndefined();
      expect(await threads.threadsOf(TICKET)).toEqual([]);
      expect(await threads.ticketAt('C1', '1.0001')).toBeUndefined();
      expect(await threads.takeDescription(TICKET, 'C1')).toBe(false);
      expect(await threads.find(OTHER, 'C1')).toBe('1.0002');
    }));
}
