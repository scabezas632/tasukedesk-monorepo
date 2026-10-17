import { describe, expect, it } from 'vitest';
import { planTickets } from '../builders.js';
import { deskOf, escalationWords, planEscalations } from '../escalation-plan.js';
import type { EscalationPlan } from '../escalation-plan.js';

const OPEN_ENDS = ['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION'];
const ticketsWith = (plans: readonly EscalationPlan[], open: boolean): Set<number> => new Set(plans.filter((plan) => OPEN_ENDS.includes(plan.ends) === open).map((plan) => plan.ticketIndex));

describe('planEscalations', () => {
  const tickets = planTickets(12, true);

  it('ends in every state of an escalation, with a round trip of information and notes from both sides', () => {
    const plans = planEscalations(tickets, 2);
    expect(new Set(plans.map((plan) => plan.ends))).toEqual(new Set(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']));
    expect(plans.some((plan) => plan.steps.includes('request') && plan.steps.includes('provide'))).toBe(true);
    const steps = plans.flatMap((plan) => plan.steps);
    expect(steps).toContain('specialist-note');
    expect(steps).toContain('desk-note');
  });

  it('redirects one from the first specialist team to the second when the product has two', () => {
    const redirected = planEscalations(tickets, 2).filter((plan) => plan.steps.includes('redirect'));
    expect(redirected).toHaveLength(1);
    expect(redirected[0]).toMatchObject({ team: 0, redirectTo: 1, ends: 'PENDING' });
  });

  it('keeps every escalation at the only specialist team, without redirects, when there is one', () => {
    const plans = planEscalations(tickets, 1);
    expect(plans.every((plan) => plan.team === 0 && plan.redirectTo === null && !plan.steps.includes('redirect'))).toBe(true);
    expect(new Set(plans.map((plan) => plan.ends))).toEqual(new Set(['PENDING', 'IN_PROGRESS', 'AWAITING_INFORMATION', 'RESOLVED', 'RETURNED']));
  });

  it('only escalates tickets that stay open or on hold, never one the batch solves, closes or discards (golden rule 6)', () => {
    const many = planTickets(60, true);
    for (const plan of planEscalations(many, 2)) {
      const outcome = many[plan.ticketIndex]?.outcome;
      expect(outcome?.kind === 'state' && ['OPEN', 'ON_HOLD'].includes(outcome.target)).toBe(true);
    }
  });

  it('keeps the open and the closed escalations on different tickets, so a ticket whose escalations all closed is back in OPEN', () => {
    const plans = planEscalations(tickets, 2);
    const open = ticketsWith(plans, true);
    for (const ticket of ticketsWith(plans, false)) expect(open.has(ticket)).toBe(false);
  });

  it('leaves open escalations on tickets of both help desk agents, so each sees them as assigned and as the team', () => {
    const open = [...ticketsWith(planEscalations(tickets, 2), true)];
    expect(new Set(open.map((index) => deskOf(tickets[index]!)))).toEqual(new Set([0, 1]));
  });

  it('scales with the tickets of the product', () => {
    const small = planEscalations(planTickets(20, false), 2);
    const large = planEscalations(planTickets(120, false), 2);
    expect(large.length).toBeGreaterThan(small.length);
    expect(new Set(large.map((plan) => plan.index)).size).toBe(large.length);
  });

  it('plans nothing when no ticket can carry an escalation', () => {
    expect(planEscalations(planTickets(2, false), 2)).toEqual([]);
  });
});

describe('deskOf', () => {
  it('is the help desk agent who holds the ticket: the one whose turn it is, or the other one after a reassignment', () => {
    const [, reassigned, , self] = planTickets(4, false);
    expect(reassigned!.assignment).toBe('reassigned');
    expect(deskOf(reassigned!)).toBe(0);
    expect(self!.assignment).toBe('self');
    expect(deskOf(self!)).toBe(1);
  });
});

describe('escalationWords', () => {
  it('keeps every text non-empty and inside the API limits', () => {
    for (let index = 0; index < 20; index++) {
      const words = escalationWords(index);
      for (const reason of [words.reason, words.returnReason, words.redirectReason]) expect(reason.length).toBeGreaterThan(0);
      for (const reason of [words.reason, words.returnReason, words.redirectReason]) expect(reason.length).toBeLessThanOrEqual(1000);
      for (const text of [words.summary, words.question, words.answer, words.specialistNote, words.deskNote, words.resolution]) expect(text.length).toBeGreaterThan(0);
      for (const text of [words.summary, words.question, words.answer, words.specialistNote, words.deskNote, words.resolution]) expect(text.length).toBeLessThanOrEqual(5000);
    }
  });
});
