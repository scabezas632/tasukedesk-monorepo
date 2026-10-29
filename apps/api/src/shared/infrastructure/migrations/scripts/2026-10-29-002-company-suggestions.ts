import { UuidV7IdGenerator } from '../../uuid-v7-id-generator.js';
import { fromBinary, toBinary } from '../../persistence/uuid-binary.js';
import type { Binary } from '../../persistence/uuid-binary.js';
import type { Migration, MigrationContext, MigrationDb } from '../migration.js';

/** Frozen with the migration: the names and shapes as they were when it was written, never imported from code that may change. */
const CONTACTS = 'contacts';
const COMPANIES = 'companies';
const SUGGESTIONS = 'company_suggestions';
const PAGE = 500;

/** The free mailbox providers of ADR-0032 as they were when this ran (a copy: the live list may grow; the list endpoint counts every row it shows again). */
const FREE_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com', 'googlemail.com',
  'outlook.com', 'outlook.es', 'outlook.cl', 'hotmail.com', 'hotmail.es', 'hotmail.cl', 'hotmail.co.uk', 'live.com', 'live.cl', 'msn.com',
  'yahoo.com', 'yahoo.es', 'yahoo.cl', 'yahoo.com.ar', 'yahoo.com.mx', 'ymail.com', 'rocketmail.com',
  'icloud.com', 'me.com', 'mac.com',
  'aol.com',
  'proton.me', 'protonmail.com', 'pm.me', 'tutanota.com', 'tuta.io', 'fastmail.com', 'hey.com', 'zoho.com',
  'gmx.com', 'gmx.net', 'gmx.de', 'web.de', 't-online.de', 'mail.com',
  'yandex.com', 'yandex.ru', 'mail.ru',
  'qq.com', '163.com', '126.com', 'naver.com',
  'orange.fr', 'wanadoo.fr', 'free.fr', 'libero.it',
  'terra.com.br', 'bol.com.br', 'terra.cl', 'vtr.net', 'entelchile.net', 'latinmail.com',
]);

interface ContactRow {
  _id: Binary;
  tenantId: Binary;
  pii?: { emailDomain?: unknown };
}

interface CompanyRow {
  _id: Binary;
  tenantId: Binary;
  domains?: unknown;
}

interface Tally {
  readonly tenantId: Binary;
  readonly domain: string;
  count: number;
}

const keyOf = (tenantId: Binary, domain: string): string => `${fromBinary(tenantId)} ${domain}`;

/**
 * ADR-0092 §3: builds the read model of the suggestions of companies (`company_suggestions`, one row per tenant and domain) from the contacts already stored, which
 * the live recount (`CompanySuggestionsHandler`) only reaches when each of them changes. Without an aggregation pipeline, as the app reads them: the contacts without
 * company that have a domain (`pii.emailDomain`, `2026-10-29-001`) are walked in pages by `_id` and tallied in memory per tenant and domain (a few numbers per
 * domain, never an address), the domains the companies own are read the same way, and every domain that is no free provider and no company's is upserted with its
 * number. Never logs a domain (it may be a person's own, ADR-0092 §4).
 *
 * Idempotent and safe beside the live recount: the number is SET (never added to), and the id and the dismissal of a row that exists are kept, so a rerun writes
 * the same rows. A number that a recount wrote meanwhile may be replaced by this slightly older one; the list counts each row it shows again, which puts it right.
 */
export const companySuggestions = {
  id: '2026-10-29-002-company-suggestions',
  target: 'organization' as const,
  async up(db: MigrationDb, _context?: MigrationContext, page = PAGE): Promise<void> {
    const tallies = new Map<string, Tally>();
    let after: Binary | undefined;
    for (;;) {
      const filter = { companyId: null, tenantId: { $exists: true }, 'pii.emailDomain': { $type: 'string' }, ...(after === undefined ? {} : { _id: { $gt: after } }) };
      const contacts = await db.collection<ContactRow>(CONTACTS).find(filter as never, { projection: { _id: 1, tenantId: 1, 'pii.emailDomain': 1 }, sort: { _id: 1 }, limit: page }).toArray();
      for (const contact of contacts) {
        const domain = typeof contact.pii?.emailDomain === 'string' ? contact.pii.emailDomain.toLowerCase() : undefined;
        if (domain === undefined || domain === '' || FREE_EMAIL_DOMAINS.has(domain)) continue;
        const key = keyOf(contact.tenantId, domain);
        const tally = tallies.get(key);
        if (tally === undefined) tallies.set(key, { tenantId: contact.tenantId, domain, count: 1 });
        else tally.count += 1;
      }
      if (contacts.length < page) break;
      after = contacts[contacts.length - 1]?._id;
    }
    if (tallies.size === 0) return;

    let afterCompany: Binary | undefined;
    for (;;) {
      const filter = { tenantId: { $exists: true }, 'domains.0': { $exists: true }, ...(afterCompany === undefined ? {} : { _id: { $gt: afterCompany } }) };
      const companies = await db.collection<CompanyRow>(COMPANIES).find(filter as never, { projection: { _id: 1, tenantId: 1, domains: 1 }, sort: { _id: 1 }, limit: page }).toArray();
      for (const company of companies) {
        for (const domain of Array.isArray(company.domains) ? company.domains : []) if (typeof domain === 'string') tallies.delete(keyOf(company.tenantId, domain.toLowerCase()));
      }
      if (companies.length < page) break;
      afterCompany = companies[companies.length - 1]?._id;
    }

    const ids = new UuidV7IdGenerator();
    const upserts = [...tallies.values()].map((tally) => ({
      updateOne: {
        filter: { tenantId: tally.tenantId, domain: tally.domain },
        update: { $set: { contactCount: tally.count }, $setOnInsert: { _id: toBinary(ids.next()), dismissed: false } },
        upsert: true,
      },
    }));
    for (let start = 0; start < upserts.length; start += page) await db.collection(SUGGESTIONS).bulkWrite(upserts.slice(start, start + page), { ordered: false });
  },
} satisfies Migration;
