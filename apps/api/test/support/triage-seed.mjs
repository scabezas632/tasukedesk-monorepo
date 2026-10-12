// Development and test support ONLY (SP-9): puts a ticket in the triage queue (ADR-0018) straight into MongoDB, as the mail intake of SP-4 will open one.
// No route of the API creates a triage ticket, and none may: this file is not part of the build (it lives under test/) and needs the database's address.
// `mongo-triage-seed.mongo.spec.ts` loads what it writes through the real repositories and the real reader, so a change of the stored layout fails there.
//
// As a script: MONGODB_URI=<uri of the API's database> node test/support/triage-seed.mjs '{"subject":"...","body":"..."}'
// prints {"id":"...","number":"TRI-n"}. As a module: `seedTriageTicket(db, input)` with a driver `Db`.
import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import mongoose from 'mongoose';

/** The tenant of a self-hosted installation (shared/kernel/default-tenant.ts). */
export const DEFAULT_TENANT_ID = '00000000-0000-7000-a000-000000000001';
const PRIORITY_RANK = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };

const uuid = (text) => new mongoose.mongo.UUID(text);

/** A UUIDv7 (RFC 9562) from the clock, as the domain's `IdGenerator` makes them: the order of creation, which the keyset pages rely on. */
function uuidV7(now = Date.now()) {
  const hex = now.toString(16).padStart(12, '0') + randomUUID().replaceAll('-', '').slice(12);
  const chars = hex.split('');
  chars[12] = '7';
  chars[16] = ((parseInt(chars[16], 16) & 0x3) | 0x8).toString(16);
  const v = chars.join('');
  return `${v.slice(0, 8)}-${v.slice(8, 12)}-${v.slice(12, 16)}-${v.slice(16, 20)}-${v.slice(20, 32)}`;
}

/**
 * Writes one ticket in `PENDING_TRIAGE` with its first customer message, numbered from the tenant's `TRI` counter, and answers its id and number.
 * @param {NonNullable<import('mongoose').Connection['db']>} db
 * @param {{ tenantId?: string, subject?: string | null, body?: string, displayName?: string, email?: string, priority?: 'LOW' | 'NORMAL' | 'HIGH' | 'URGENT', at?: Date }} [input]
 */
export async function seedTriageTicket(db, input = {}) {
  const tenantId = input.tenantId ?? DEFAULT_TENANT_ID;
  const at = input.at ?? new Date();
  const body = input.body ?? 'Hello, I wrote to the general support address.';
  const subject = input.subject === undefined ? 'A question for support' : input.subject;
  const priority = input.priority ?? 'NORMAL';
  const counter = await db.collection('counters').findOneAndUpdate({ _id: `${tenantId}:TRI` }, { $inc: { seq: 1 }, $setOnInsert: { tenantId: uuid(tenantId) } }, { upsert: true, returnDocument: 'after' });
  const number = `TRI-${counter.seq}`;
  const [id, messageId, contactId] = [uuidV7(at.getTime()), uuidV7(at.getTime()), uuidV7(at.getTime())];
  const excerpt = body.replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, 140).trimEnd();
  await db.collection('tickets').insertOne({
    _id: uuid(id),
    version: 1,
    tenantId: uuid(tenantId),
    number,
    productId: null,
    ownerTeamId: null,
    assigneeId: null,
    state: 'PENDING_TRIAGE',
    statusId: null,
    statusCategory: null,
    workflowVersion: null,
    discard: null,
    priority,
    priorityRank: PRIORITY_RANK[priority],
    topicId: null,
    source: 'EMAIL',
    externalId: null,
    contactId: uuid(contactId),
    contact: { companyId: null, pii: { displayName: input.displayName ?? 'Jane Customer', email: input.email ?? `jane-${messageId.slice(-8)}@example.test` } },
    createdAt: at,
    firstResponseAt: null,
    lastMessageAt: at,
    messageCount: 1,
    origin: null,
    pii: { subject, originalSubject: subject, excerpt },
  });
  await db.collection('messages').insertOne({
    _id: uuid(messageId),
    version: 1,
    tenantId: uuid(tenantId),
    ticketId: uuid(id),
    visibility: 'PUBLIC',
    author: { type: 'CONTACT', id: uuid(contactId) },
    createdAt: at,
    reply: null,
    pii: { body },
  });
  return { id, number };
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const uri = process.env.MONGODB_URI;
  if (uri === undefined) throw new Error('MONGODB_URI is required');
  const connection = await mongoose.createConnection(uri).asPromise();
  try {
    console.log(JSON.stringify(await seedTriageTicket(connection.db, JSON.parse(process.argv[2] ?? '{}'))));
  } finally {
    await connection.close();
  }
}
