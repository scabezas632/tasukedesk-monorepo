import { beforeEach, describe, expect, it } from 'vitest';
import type { AutomationRuleRun, AutomationRuleRunLog, AutomationTicketTally } from '../../../domain/automation-rule-run.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const RULE = '00000000-0000-7000-8000-0000000000bb';
const OTHER_RULE = '00000000-0000-7000-8000-0000000000bc';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const AT = new Date('2026-10-24T12:00:00.000Z');

const run = (n: number, overrides: Partial<AutomationRuleRun> = {}): AutomationRuleRun => ({
  id: `00000000-0000-7000-8000-${String(n).padStart(12, '0')}`,
  ruleId: RULE,
  productId: PRODUCT,
  ticketId: TICKET,
  event: 'TICKET_CREATED',
  triggerEventId: `00000000-0000-7000-8000-${String(n + 500).padStart(12, '0')}`,
  ranAt: AT,
  actions: [{ type: 'SET_PRIORITY', outcome: 'DONE' }, { type: 'SET_STATUS_CATEGORY', outcome: 'REFUSED', code: 'NO_TRANSITION_TO_CATEGORY' }],
  ...overrides,
});

/** The run log and the tally of ADR-0085 §4, §7, run against each adapter. */
export function automationRuleRunsContract(make: () => Promise<{ runs: AutomationRuleRunLog; tally: AutomationTicketTally; reset: () => Promise<void> }>): void {
  describe('automation rule runs and ticket tallies (contract)', () => {
    let runs: AutomationRuleRunLog;
    let tally: AutomationTicketTally;

    beforeEach(async () => {
      const made = await make();
      await made.reset();
      ({ runs, tally } = made);
    });

    it('keeps a run as it was recorded, once per rule and trigger event', async () => {
      await runs.record(run(1));
      await runs.record(run(2, { triggerEventId: run(1).triggerEventId }));
      expect(await runs.pageOf(RULE, { limit: 10 })).toEqual([run(1)]);
    });

    it('keeps what an action changed, with nothing for a field that had no value (ADR-0148 §1), and nothing for an action that names none', async () => {
      const actions: AutomationRuleRun['actions'] = [
        { type: 'SET_PRIORITY', outcome: 'DONE', change: { from: 'NORMAL', to: 'HIGH' } },
        { type: 'SET_TOPIC', outcome: 'DONE', change: { from: null, to: '00000000-0000-7000-8000-0000000000c7' } },
        { type: 'ADD_INTERNAL_NOTE', outcome: 'DONE' },
      ];
      await runs.record(run(1, { actions }));
      expect((await runs.pageOf(RULE, { limit: 10 }))[0]?.actions).toEqual(actions);
    });

    it('keeps a run of a rule by time, which ran on the hourly check and on no event (ADR-0085 §4)', async () => {
      await runs.record(run(1, { event: null }));
      expect(await runs.pageOf(RULE, { limit: 10 })).toEqual([run(1, { event: null })]);
    });

    it('pages the runs of one rule, newest first, after a run id', async () => {
      for (const n of [1, 2, 3]) await runs.record(run(n));
      await runs.record(run(4, { ruleId: OTHER_RULE }));
      expect((await runs.pageOf(RULE.toUpperCase(), { limit: 2 })).map((entry) => entry.id)).toEqual([run(3).id, run(2).id]);
      expect((await runs.pageOf(RULE, { limit: 2, after: run(2).id })).map((entry) => entry.id)).toEqual([run(1).id]);
      expect(await runs.pageOf('not-an-id', { limit: 2 })).toEqual([]);
    });

    it('answers when each rule last ran, by its newest run, leaving out the ones that never did (ADR-0148 §3)', async () => {
      const later = new Date(AT.getTime() + 60_000);
      await runs.record(run(1));
      await runs.record(run(3, { ranAt: later }));
      await runs.record(run(2));
      const NEVER = '00000000-0000-7000-8000-0000000000bd';
      expect([...(await runs.lastRanAtOf([RULE, NEVER, 'not-an-id']))]).toEqual([[RULE, later]]);
      expect((await runs.lastRanAtOf([])).size).toBe(0);
    });

    it('counts the automatic changes of a ticket, from none, answering the total after each', async () => {
      expect(await tally.changesOf(TICKET)).toBe(0);
      expect(await tally.add(TICKET, PRODUCT, 'e1:r1:0', AT)).toBe(1);
      expect(await tally.add(TICKET.toUpperCase(), PRODUCT, 'e1:r1:1', AT)).toBe(2);
      expect(await tally.changesOf(TICKET)).toBe(2);
    });

    it('counts a change once per key, whatever handles its event again, and answers the total then', async () => {
      expect(await tally.add(TICKET, PRODUCT, 'e1:r1:0', AT)).toBe(1);
      expect(await tally.add(TICKET, PRODUCT, 'e1:r1:0', AT)).toBe(1);
      expect(await tally.add(TICKET, PRODUCT, 'e2:r1:0', AT)).toBe(2);
      expect(await tally.changesOf(TICKET)).toBe(2);
    });
  });
}
