import { beforeEach, describe, expect, it } from 'vitest';
import { inTenant, OTHER_TENANT_ID } from '../../../../../test/support/tenant.js';
import type { AutomationTimeRuleApplication, AutomationTimeRuleApplications } from '../../../domain/automation-time-rule-application.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const RULE = '00000000-0000-7000-8000-0000000000bb';
const OTHER_RULE = '00000000-0000-7000-8000-0000000000bc';
const TICKET = '00000000-0000-7000-8000-0000000000a1';
const OTHER_TICKET = '00000000-0000-7000-8000-0000000000a2';
const ENTERED = new Date('2026-10-20T12:00:00.000Z');
const LATER = new Date('2026-10-22T12:00:00.000Z');
const AT = new Date('2026-10-25T12:00:00.000Z');

let sequence = 0;
const application = (overrides: Partial<AutomationTimeRuleApplication> = {}): AutomationTimeRuleApplication => {
  sequence += 1;
  return { id: `00000000-0000-7000-8000-${String(sequence).padStart(12, '0')}`, ruleId: RULE, productId: PRODUCT, ticketId: TICKET, statusEnteredAt: ENTERED, appliedAt: AT, ...overrides };
};

/** The remembered applications of the rules by time (ADR-0085 §4, «sin repetirse»), run against each adapter. */
export function automationTimeRuleApplicationsContract(make: () => Promise<{ applications: AutomationTimeRuleApplications; reset: () => Promise<void> }>): void {
  describe('automation time rule applications (contract)', () => {
    let applications: AutomationTimeRuleApplications;

    beforeEach(async () => {
      const made = await make();
      await made.reset();
      ({ applications } = made);
    });

    it('remembers a rule per ticket with the instant the ticket entered its status, by any letter case of the ids', async () => {
      const first = application();
      await applications.remember(first);
      await applications.remember(application({ ruleId: OTHER_RULE, statusEnteredAt: LATER }));
      expect(await applications.appliedTo(RULE.toUpperCase(), [TICKET.toUpperCase(), OTHER_TICKET, 'not-an-id'])).toEqual(new Map([[TICKET, ENTERED]]));
      expect(await applications.ofTicket(TICKET.toUpperCase())).toEqual(expect.arrayContaining([first, expect.objectContaining({ ruleId: OTHER_RULE, statusEnteredAt: LATER })]));
      expect(await applications.ofTicket(OTHER_TICKET)).toEqual([]);
    });

    it('keeps one per rule and ticket: remembering again replaces the instant and keeps the first id', async () => {
      const first = application();
      await applications.remember(first);
      await applications.remember(application({ statusEnteredAt: LATER, appliedAt: LATER }));
      expect(await applications.ofTicket(TICKET)).toEqual([{ ...first, statusEnteredAt: LATER, appliedAt: LATER }]);
    });

    // ADR-0091 §5: a change of a company's tags re-arms the rules by time on company tags, walking what each of them remembers, page after page.
    it('lists the tickets one rule is remembered for, by ticket id, page after page, by any letter case of the rule', async () => {
      const THIRD_TICKET = '00000000-0000-7000-8000-0000000000a3';
      await applications.remember(application({ ticketId: THIRD_TICKET }));
      await applications.remember(application({ ticketId: TICKET }));
      await applications.remember(application({ ticketId: OTHER_TICKET }));
      await applications.remember(application({ ruleId: OTHER_RULE }));
      const first = await applications.ofRule(RULE.toUpperCase(), 2);
      expect(first.map((kept) => kept.ticketId)).toEqual([TICKET, OTHER_TICKET]);
      expect((await applications.ofRule(RULE, 2, OTHER_TICKET.toUpperCase())).map((kept) => [kept.ruleId, kept.ticketId, kept.statusEnteredAt])).toEqual([[RULE, THIRD_TICKET, ENTERED]]);
      expect(await applications.ofRule(RULE, 2, THIRD_TICKET)).toEqual([]);
      expect(await applications.ofRule('not-an-id', 2)).toEqual([]);
    });

    it('forgets one rule of the ticket, idempotently, and leaves the others', async () => {
      await applications.remember(application());
      await applications.remember(application({ ruleId: OTHER_RULE }));
      await applications.forget(RULE.toUpperCase(), TICKET, ENTERED);
      await applications.forget(RULE, TICKET, ENTERED);
      await applications.forget('not-an-id', TICKET, ENTERED);
      expect((await applications.ofTicket(TICKET)).map((kept) => kept.ruleId)).toEqual([OTHER_RULE]);
      expect(await applications.appliedTo(RULE, [TICKET])).toEqual(new Map());
    });

    it('forgets only the application that was read: one remembered since for a new stay of the ticket in its status is kept', async () => {
      await applications.remember(application({ statusEnteredAt: LATER }));
      await applications.forget(RULE, TICKET, ENTERED);
      expect(await applications.appliedTo(RULE, [TICKET])).toEqual(new Map([[TICKET, LATER]]));
    });

    it('remembers, finds and forgets an application remembered with upper-case ids', async () => {
      await applications.remember(application({ ruleId: RULE.toUpperCase(), ticketId: TICKET.toUpperCase() }));
      expect(await applications.appliedTo(RULE, [TICKET])).toEqual(new Map([[TICKET, ENTERED]]));
      expect(await applications.ofTicket(TICKET)).toEqual([expect.objectContaining({ ruleId: RULE, ticketId: TICKET })]);
      await applications.forget(RULE, TICKET, ENTERED);
      expect(await applications.ofTicket(TICKET)).toEqual([]);
    });

    it('forgets every ticket of one rule at once, idempotently, and leaves the other rules', async () => {
      await applications.remember(application());
      await applications.remember(application({ ticketId: OTHER_TICKET }));
      await applications.remember(application({ ruleId: OTHER_RULE }));
      await applications.forgetRule(RULE.toUpperCase());
      await applications.forgetRule(RULE);
      await applications.forgetRule('not-an-id');
      expect(await applications.appliedTo(RULE, [TICKET, OTHER_TICKET])).toEqual(new Map());
      expect((await applications.ofTicket(TICKET)).map((kept) => kept.ruleId)).toEqual([OTHER_RULE]);
    });

    it('sees nothing of another tenant', async () => {
      await applications.remember(application());
      expect(await inTenant(OTHER_TENANT_ID, () => applications.ofTicket(TICKET))).toEqual([]);
      expect(await inTenant(OTHER_TENANT_ID, () => applications.appliedTo(RULE, [TICKET]))).toEqual(new Map());
      await inTenant(OTHER_TENANT_ID, () => applications.forgetRule(RULE));
      expect(await applications.ofTicket(TICKET)).toHaveLength(1);
    });
  });
}
