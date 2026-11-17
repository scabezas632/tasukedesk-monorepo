import { describe, expect, it } from 'vitest';
import { satisfactionEventSchemas, satisfactionEventSchemasV2 } from '../satisfaction-events.js';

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

  // ADR-0089 §1: a v1 row predates the facts; an event written as schemaVersion 2 must carry them all (topicId present, null when the ticket has none).
  it('declares a schemaVersion 2 contract for every satisfaction event', () => {
    expect(Object.keys(satisfactionEventSchemasV2).sort()).toEqual(Object.keys(valid).sort());
  });

  for (const [type, payload] of Object.entries(v2)) {
    it(`accepts ${type} with every fact under the schemaVersion 2 contract`, () => {
      expect(satisfactionEventSchemasV2[type as keyof typeof v2].safeParse(payload).success).toBe(true);
    });
  }

  it('accepts survey-skipped under the schemaVersion 2 contract (it gained no facts)', () => {
    expect(satisfactionEventSchemasV2['satisfaction.survey-skipped'].safeParse(valid['satisfaction.survey-skipped']).success).toBe(true);
  });

  it.each([
    ['satisfaction.survey-sent', 'scale'],
    ['satisfaction.survey-sent', 'source'],
    ['satisfaction.survey-sent', 'topicId'],
    ['satisfaction.rated', 'scale'],
    ['satisfaction.rated', 'source'],
    ['satisfaction.rated', 'topicId'],
    ['satisfaction.rated', 'ownerTeamId'],
  ] as const)('refuses %s without %s under the schemaVersion 2 contract, and accepts it as schemaVersion 1', (type, fact) => {
    const payload: Record<string, unknown> = { ...v2[type] };
    delete payload[fact];
    expect(satisfactionEventSchemasV2[type].safeParse(payload).success).toBe(false);
    expect(satisfactionEventSchemas[type].safeParse(payload).success).toBe(true);
  });

  it.each(['EXCLUDED_COMPANY', 'EXCLUDED_TOPIC'])('accepts survey-skipped for the exclusion list reason %s under both contracts (ADR-0086 §11)', (reason) => {
    const payload = { ...valid['satisfaction.survey-skipped'], reason };
    expect(satisfactionEventSchemas['satisfaction.survey-skipped'].safeParse(payload).success).toBe(true);
    expect(satisfactionEventSchemasV2['satisfaction.survey-skipped'].safeParse(payload).success).toBe(true);
  });

  it('refuses survey-skipped with resolution cycle zero', () => {
    expect(satisfactionEventSchemas['satisfaction.survey-skipped'].safeParse({ ...valid['satisfaction.survey-skipped'], resolutionCycle: 0 }).success).toBe(false);
  });

  // ADR-0116 §15: the group and the alias the ticket entered through, ids only; optional under both contracts, so the rows written before keep parsing.
  const GROUP = '00000000-0000-7000-8000-000000000008';
  const ALIAS = '00000000-0000-7000-8000-000000000009';
  it.each(['satisfaction.survey-sent', 'satisfaction.rated'] as const)('accepts %s with the group and the alias of the ticket, or null without them', (type) => {
    for (const schemas of [satisfactionEventSchemas, satisfactionEventSchemasV2]) {
      expect(schemas[type].safeParse({ ...v2[type], groupId: GROUP, aliasId: ALIAS }).success).toBe(true);
      expect(schemas[type].safeParse({ ...v2[type], groupId: null, aliasId: null }).success).toBe(true);
      expect(schemas[type].safeParse(v2[type]).success).toBe(true);
      expect(schemas[type].safeParse({ ...v2[type], groupId: GROUP, aliasId: 'Nueva Obra' }).success).toBe(false);
    }
  });
});
