import { mongo } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../../test/support/mongo.js';
import type { MigrationDb } from '../../migration.js';
import { MIGRATIONS } from '../../registry.js';
import { ticketPersonalContextUnderPii } from '../2026-11-21-001-ticket-personal-context-under-pii.js';

/** The part of a stored ticket this spec reads and writes. */
interface TicketRow {
  _id: string;
  [field: string]: unknown;
}

const NOTES = new mongo.UUID('00000000-0000-7000-8000-00000000f201');
const PLATFORM = new mongo.UUID('00000000-0000-7000-8000-00000000f202');
const PAGE_NOTE = new mongo.UUID('00000000-0000-7000-8000-00000000f203');
const SEATS = new mongo.UUID('00000000-0000-7000-8000-00000000f204');
const LEGACY_DATE = new mongo.UUID('00000000-0000-7000-8000-00000000f205');
const CONTEXT = { sourcePage: { url: 'https://canary.example.test/obra', title: 'Canary' }, browser: 'Canary Browser', os: 'Canary OS', viewport: { width: 1280, height: 800 }, language: 'es-CL', widgetVersion: '1.2.3' };
const PII = { subject: 'Canary subject', originalSubject: null, excerpt: 'Canary excerpt' };

/** A ticket as the layout before this migration stored it: the system context and every value outside `pii`. Only the fields the migration reads. */
const aLegacyTicket = (id: string, fields: Record<string, unknown> = {}): TicketRow => ({
  _id: id,
  tenantId: 'tenant-a',
  version: 4,
  pii: { ...PII },
  systemContext: CONTEXT,
  customFields: [
    { fieldId: NOTES, key: 'notes', type: 'TEXT', fill: 'MANUAL', value: 'Canary note' },
    { fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' },
    { fieldId: PAGE_NOTE, key: 'pageNote', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', value: 'Canary page text' },
    { fieldId: SEATS, key: 'seats', type: 'NUMBER', fill: 'CONTEXT', trust: 'SIGNED', value: 12 },
    // Stored before phase 3 (never released): no type, so it cannot be told from a DATE and stays where it is.
    { fieldId: LEGACY_DATE, key: 'since', value: '2026-11-01' },
  ],
  ...fields,
});

/** ADR-0118 §3, §8 and ADR-0021 (Fase 4): the system context and the text of TEXT values move under `pii`, where the anonymizer will clear them. */
describe('migration 2026-11-21-001-ticket-personal-context-under-pii', () => {
  let database: TestDatabase;
  let db: MigrationDb;
  beforeAll(async () => {
    database = await openTestDatabase();
    db = database.connection.db as MigrationDb;
  });
  afterAll(async () => {
    await database.close();
  });
  beforeEach(async () => {
    await db.collection('tickets').deleteMany({});
  });
  const ticketOf = async (id: string): Promise<TicketRow | null> => db.collection<TicketRow>('tickets').findOne({ _id: id });

  it('is registered for every organization location', () => {
    expect(MIGRATIONS).toContain(ticketPersonalContextUnderPii);
    expect(ticketPersonalContextUnderPii.target).toBe('organization');
  });

  it('moves the system context and the text of every TEXT value under `pii`, keeping each entry in its place and every other value and fact as it was', async () => {
    await db.collection<TicketRow>('tickets').insertOne(aLegacyTicket('t1'));
    await ticketPersonalContextUnderPii.up(db);

    const moved = await ticketOf('t1');
    expect(moved).toMatchObject({ version: 4, systemContext: null });
    expect(moved?.['pii']).toEqual({
      ...PII,
      systemContext: CONTEXT,
      customFieldTexts: [
        { fieldId: NOTES, value: 'Canary note' },
        { fieldId: PAGE_NOTE, value: 'Canary page text' },
      ],
    });
    expect(moved?.['customFields']).toEqual([
      { fieldId: NOTES, key: 'notes', type: 'TEXT', fill: 'MANUAL' },
      { fieldId: PLATFORM, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'App móvil' },
      { fieldId: PAGE_NOTE, key: 'pageNote', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE' },
      { fieldId: SEATS, key: 'seats', type: 'NUMBER', fill: 'CONTEXT', trust: 'SIGNED', value: 12 },
      { fieldId: LEGACY_DATE, key: 'since', value: '2026-11-01' },
    ]);
    expect(JSON.stringify({ ...moved, pii: undefined })).not.toMatch(/canary/i);
  });

  it('gives a ticket stored before ADR-0039 (no `pii`) one with the moved data only, and a ticket without context or texts empty ones', async () => {
    const withoutPii = aLegacyTicket('no-pii');
    delete withoutPii['pii'];
    await db.collection<TicketRow>('tickets').insertMany([withoutPii, aLegacyTicket('plain', { systemContext: null, customFields: [] }), aLegacyTicket('before-0118', { systemContext: undefined, customFields: undefined })]);
    await db.collection<TicketRow>('tickets').updateOne({ _id: 'before-0118' }, { $unset: { systemContext: '', customFields: '' } });
    await ticketPersonalContextUnderPii.up(db);

    expect((await ticketOf('no-pii'))?.['pii']).toEqual({ systemContext: CONTEXT, customFieldTexts: [{ fieldId: NOTES, value: 'Canary note' }, { fieldId: PAGE_NOTE, value: 'Canary page text' }] });
    expect((await ticketOf('plain'))?.['pii']).toEqual({ ...PII, systemContext: null, customFieldTexts: [] });
    expect(await ticketOf('before-0118')).toEqual({ _id: 'before-0118', tenantId: 'tenant-a', version: 4, pii: { ...PII } }); // nothing to move: untouched
  });

  it('takes a document an older pod wrote over a moved one (both outside again) as the latest, and running again changes nothing', async () => {
    await db.collection<TicketRow>('tickets').insertOne(aLegacyTicket('t1'));
    await ticketPersonalContextUnderPii.up(db);
    const once = await ticketOf('t1');
    await ticketPersonalContextUnderPii.up(db);
    expect(await ticketOf('t1')).toEqual(once);

    // An older pod saves the ticket: its whole `pii` without the two keys, the context and the values outside again (a new note).
    const rewritten = aLegacyTicket('t1').customFields as Array<Record<string, unknown>>;
    await db.collection<TicketRow>('tickets').updateOne({ _id: 't1' }, { $set: { pii: { ...PII }, systemContext: { ...CONTEXT, browser: 'Canary Browser 2' }, customFields: [{ ...rewritten[0], value: 'Canary newer note' }, ...rewritten.slice(1)] } });
    await ticketPersonalContextUnderPii.up(db);

    expect(await ticketOf('t1')).toMatchObject({
      systemContext: null,
      pii: { systemContext: { browser: 'Canary Browser 2' }, customFieldTexts: [{ fieldId: NOTES, value: 'Canary newer note' }, { fieldId: PAGE_NOTE, value: 'Canary page text' }] },
    });
  });

  it('runs on a location that never had a ticket', async () => {
    await db.collection('tickets').drop().catch(() => undefined);
    await expect(ticketPersonalContextUnderPii.up(db)).resolves.toBeUndefined();
  });
});
