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

  // ADR-0089 §1: schemaVersion 2 adds what the CSAT projection needs; v1 rows still in the outbox keep parsing.
  const TOPIC = '00000000-0000-7000-8000-000000000007';
  const v2 = {
    'satisfaction.survey-sent': { ...valid['satisfaction.survey-sent'], scale: 'THUMBS', source: 'EMAIL', topicId: TOPIC },
    'satisfaction.rated': { ...valid['satisfaction.rated'], scale: 'ONE_TO_FIVE', source: 'WEB', ownerTeamId: TEAM, topicId: null },
  } as const;

  for (const [type, payload] of Object.entries(v2)) {
    it(`accepts ${type} in schemaVersion 2`, () => {
      expect(satisfactionEventSchemas[type as keyof typeof v2].safeParse(payload).success).toBe(true);
    });
  }

  it('refuses a v2 payload with a scale or a source outside the closed sets', () => {
    expect(satisfactionEventSchemas['satisfaction.survey-sent'].safeParse({ ...v2['satisfaction.survey-sent'], scale: 'STARS' }).success).toBe(false);
    expect(satisfactionEventSchemas['satisfaction.rated'].safeParse({ ...v2['satisfaction.rated'], source: 'SLACK' }).success).toBe(false);
  });

  it('refuses survey-skipped with resolution cycle zero', () => {
    expect(satisfactionEventSchemas['satisfaction.survey-skipped'].safeParse({ ...valid['satisfaction.survey-skipped'], resolutionCycle: 0 }).success).toBe(false);
  });
});
