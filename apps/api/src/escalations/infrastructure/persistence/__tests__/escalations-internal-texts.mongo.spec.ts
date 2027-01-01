import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { inTenant, OTHER_TENANT_ID, scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import { EscalationSchema } from '../escalation.schema.js';
import type { EscalationDoc } from '../escalation.schema.js';
import { EscalationsInternalTexts } from '../escalations-internal-texts.js';
import { MongoEscalationRepository } from '../mongo-escalation.repository.js';

const idOf = (kind: string, n: number): string => `00000000-0000-7000-8000-${kind}${String(n).padStart(12 - kind.length, '0')}`;
const [TICKET, OTHER_TICKET, ID] = [idOf('a', 1), idOf('a', 2), idOf('c', 1)];
const at = (day: number): Date => new Date(Date.UTC(2027, 0, day));

describe('EscalationsInternalTexts', () => {
  let db: TestDatabase;
  let texts: EscalationsInternalTexts;

  beforeAll(async () => {
    db = await openTestDatabase();
    const model = db.connection.model<EscalationDoc>('Escalation', EscalationSchema);
    texts = new EscalationsInternalTexts(new MongoEscalationRepository(scoped(model), undefined as never));
  });
  beforeEach(async () => {
    await db.connection.collection('escalations').deleteMany({});
  });
  afterAll(async () => {
    await db.close();
  });

  const escalation = async (n: number, ticketIds: readonly string[], over: Record<string, unknown> = {}): Promise<void> => {
    const doc: Record<string, unknown> = {
      tenantId: toBinary(TEST_TENANT_ID), _id: toBinary(idOf('e', n)), version: 1, productId: toBinary(ID), ownerTeamId: toBinary(ID), ticketIds: ticketIds.map(toBinary),
      windows: ticketIds.map((ticketId) => ({ ticketId: toBinary(ticketId), windowKey: toBinary(ID) })), state: 'PENDING', teamId: toBinary(ID), openedBy: toBinary(ID), openedAt: at(1),
      legs: [{ teamId: toBinary(ID), level: 2, startedAt: at(1), takenBy: null, takenAt: null, pii: { reason: null } }], informationRequests: [], notes: [], closure: null, pii: { reason: 'why', summary: 'what' }, ...over,
    };
    await db.connection.collection('escalations').insertOne(doc);
  };

  it('tells every text of the escalations the ticket opened, the oldest first', async () => {
    await escalation(1, [TICKET], {
      legs: [
        { teamId: toBinary(ID), level: 2, startedAt: at(1), takenBy: null, takenAt: null, pii: { reason: null } },
        { teamId: toBinary(ID), level: 3, startedAt: at(3), takenBy: null, takenAt: null, pii: { reason: 'redirected' } },
      ],
      informationRequests: [{ id: toBinary(ID), askedBy: toBinary(ID), askedAt: at(2), answeredBy: toBinary(ID), answeredAt: at(4), pii: { question: 'which?', answer: 'this' } }],
      notes: [{ id: toBinary(ID), authorId: toBinary(ID), createdAt: at(5), pii: { body: 'a note' } }],
      closure: { kind: 'RESOLVED', by: toBinary(ID), at: at(6), pii: { text: 'done' } },
    });
    await escalation(2, [OTHER_TICKET, TICKET]); // of the other case: its texts are not of this ticket

    const found = await texts.textsOf(TICKET);
    expect(found).toEqual(
      [['why', 1], ['what', 1], ['which?', 2], ['redirected', 3], ['this', 4], ['a note', 5], ['done', 6]].map(([text, day]) => ({ kind: 'ESCALATION', label: null, writtenAt: at(day as number), text })),
    );
    expect(await texts.countOf([TICKET, idOf('a', 9)])).toEqual(new Map([[TICKET, 7]]));
    expect(await inTenant(OTHER_TENANT_ID, () => texts.textsOf(TICKET))).toEqual([]);
  });

  it('says nothing of the texts an erasure emptied', async () => {
    await escalation(1, [TICKET], { pii: { reason: '', summary: '' } });
    expect(await texts.textsOf(TICKET)).toEqual([]);
    expect(await texts.countOf([TICKET])).toEqual(new Map());
  });
});
