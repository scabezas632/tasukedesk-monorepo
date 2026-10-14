import { beforeEach, expect, it } from 'vitest';
import type { SlackNoteEchoes } from '../../../application/ports/slack-threads.js';

const NOTE = '00000000-0000-7000-8000-0000000000d1';
const OTHER = '00000000-0000-7000-8000-0000000000d2';
const T0 = new Date('2026-10-13T12:00:00.000Z');

/** The contract of `SlackNoteEchoes` (SP-19), run against the in-memory twin and the Mongo store. `run` executes inside the organization. */
export function slackNoteEchoesContract(make: () => Promise<SlackNoteEchoes>, run: <T>(work: () => Promise<T>) => Promise<T> = (work) => work()): void {
  let echoes: SlackNoteEchoes;
  beforeEach(async () => {
    echoes = await make();
  });

  it('remembers the channel a note was written in, and only that channel', () =>
    run(async () => {
      await echoes.remember(NOTE, 'C1', T0);

      expect(await echoes.cameFrom(NOTE, 'C1')).toBe(true);
      expect(await echoes.cameFrom(NOTE, 'C2')).toBe(false);
      expect(await echoes.cameFrom(OTHER, 'C1')).toBe(false);
    }));

  it('takes the same note twice without complaint (a redelivered envelope)', () =>
    run(async () => {
      await echoes.remember(NOTE, 'C1', T0);
      await echoes.remember(NOTE, 'C1', T0);

      expect(await echoes.cameFrom(NOTE, 'C1')).toBe(true);
    }));
}
