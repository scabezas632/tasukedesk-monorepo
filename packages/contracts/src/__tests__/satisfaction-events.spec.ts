import { describe, expect, it } from 'vitest';
import { satisfactionEventSchemas } from '../satisfaction-events.js';

const TICKET = '00000000-0000-7000-8000-000000000001';
const SURVEY = '00000000-0000-7000-8000-000000000002';
const PRODUCT = '00000000-0000-7000-8000-000000000003';
const TEAM = '00000000-0000-7000-8000-000000000004';
const AGENT = '00000000-0000-7000-8000-000000000005';
const REASON = '00000000-0000-7000-8000-000000000006';

const valid = {
  'satisfaction.survey-sent': { ticketId: TICKET, surveyId: SURVEY, productId: PRODUCT, resolutionCycle: 1, assigneeId: AGENT, ownerTeamId: TEAM },
  'satisfaction.survey-skipped': { ticketId: TICKET, productId: PRODUCT, resolutionCycle: 1, reason: 'DISABLED' },
  'satisfaction.rated': { ticketId: TICKET, surveyId: SURVEY, productId: PRODUCT, resolutionCycle: 1, assigneeId: AGENT, rating: 1, reasonIds: [REASON], hasComment: false },
} as const;

describe('satisfactionEventSchemas (ADR-0086 §9)', () => {
  it('declares the satisfaction outbox events', () => {
    expect(Object.keys(satisfactionEventSchemas).sort()).toEqual(Object.keys(valid).sort());
  });

  for (const [type, payload] of Object.entries(valid)) {
    it(`accepts ${type}`, () => {
      expect(satisfactionEventSchemas[type as keyof typeof valid].safeParse(payload).success).toBe(true);
    });
  }

  it('refuses survey-skipped with resolution cycle zero', () => {
    expect(satisfactionEventSchemas['satisfaction.survey-skipped'].safeParse({ ...valid['satisfaction.survey-skipped'], resolutionCycle: 0 }).success).toBe(false);
  });
});
