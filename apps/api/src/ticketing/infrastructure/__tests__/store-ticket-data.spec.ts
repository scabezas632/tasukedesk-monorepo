import { beforeEach, describe, expect, it } from 'vitest';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { InMemoryTicketRepository } from '../../../../test/in-memory/in-memory-ticket.repository.js';
import { expectOk } from '../../../../test/support/result.js';
import { aTriageTicket } from '../../../../test/support/triage-tickets.js';
import { inTenant, TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { Contact } from '../../../contacts/domain/contact.js';
import { TagCatalog } from '../../../products/domain/tag-catalog.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { CustomFieldCatalogField, TicketCustomFieldValue } from '../../domain/ticket-custom-fields.js';
import { Ticket } from '../../domain/ticket.js';
import type { TicketSnapshot } from '../../domain/ticket.js';
import { StoreTicketData } from '../store-ticket-data.reader.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000b1';
const CONTACT = '00000000-0000-7000-8000-0000000000c9';
const COMPANY = '00000000-0000-7000-8000-0000000000c1';
const TAG_A = '00000000-0000-7000-8000-00000000aa01';
const TAG_B = '00000000-0000-7000-8000-00000000aa02';
const TAG_C = '00000000-0000-7000-8000-00000000aa03';
const FIELD_PLAN = '00000000-0000-7000-8000-00000000ff01';
const FIELD_NOTE = '00000000-0000-7000-8000-00000000ff02';
const FIELD_SECRET = '00000000-0000-7000-8000-00000000ff03';
const FIELD_PAGE = '00000000-0000-7000-8000-00000000ff04';
const FIELD_HOST = '00000000-0000-7000-8000-00000000ff05';
const FIELD_URGENT = '00000000-0000-7000-8000-00000000ff06';
const EMAIL = 'jane.canary@acme.example.com';

const run = <T>(work: () => Promise<T>): Promise<T> => inTenant(TEST_TENANT_ID, work);

const catalog: CustomFieldCatalogField[] = [
  { fieldId: FIELD_PLAN, key: 'plan', label: 'Plan', type: 'SELECT', fill: 'MANUAL', source: 'STATIC', options: [{ value: 'pro', label: 'Pro' }, { value: 'free', label: 'Free' }], archived: false, sharedWithIntegrations: true },
  { fieldId: FIELD_NOTE, key: 'site', label: 'Site', type: 'TEXT', fill: 'MANUAL', archived: false, sharedWithIntegrations: true },
  { fieldId: FIELD_SECRET, key: 'secret', label: 'Secret', type: 'TEXT', fill: 'MANUAL', archived: false, sharedWithIntegrations: false },
  { fieldId: FIELD_PAGE, key: 'page', label: 'Page', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', archived: false, sharedWithIntegrations: true },
  { fieldId: FIELD_HOST, key: 'project', label: 'Project', type: 'SELECT', fill: 'MANUAL', source: 'HOST', archived: true, sharedWithIntegrations: true },
  { fieldId: FIELD_URGENT, key: 'urgent', label: 'Urgent', type: 'CHECKBOX', fill: 'MANUAL', archived: false, sharedWithIntegrations: true },
];

const values: TicketCustomFieldValue[] = [
  { fieldId: FIELD_PLAN, key: 'plan', type: 'SELECT', fill: 'MANUAL', value: 'pro', label: 'Pro' },
  { fieldId: FIELD_NOTE, key: 'site', type: 'TEXT', fill: 'MANUAL', value: `Las Condes, write to ${EMAIL}` },
  { fieldId: FIELD_SECRET, key: 'secret', type: 'TEXT', fill: 'MANUAL', value: 'CANARY not shared' },
  { fieldId: FIELD_PAGE, key: 'page', type: 'TEXT', fill: 'CONTEXT', trust: 'PAGE', value: 'CANARY page context' },
  { fieldId: FIELD_HOST, key: 'project', type: 'SELECT', fill: 'MANUAL', value: 'p-1', label: 'Tower A' },
  { fieldId: FIELD_URGENT, key: 'urgent', type: 'CHECKBOX', fill: 'MANUAL', value: true },
];

/** ADR-0104 §2, §4: the ticket data a client outside the panel may receive, from the ticketing, products and contacts stores, with the contact's e-mail replaced. */
describe('StoreTicketData', () => {
  let tickets: InMemoryTicketRepository;
  let contacts: InMemoryContactRepository;
  let companyTags: Map<string, readonly string[]>;
  let data: StoreTicketData;

  beforeEach(async () => {
    tickets = new InMemoryTicketRepository();
    contacts = new InMemoryContactRepository();
    companyTags = new Map([[`${PRODUCT}:${COMPANY}`, [TAG_C, TAG_A]]]);
    const tags = TagCatalog.fromSnapshot({
      id: PRODUCT,
      version: 1,
      tags: [
        { id: TAG_A, name: 'Churn risk', color: null, archived: false },
        { id: TAG_B, name: `Old ${EMAIL}`, color: null, archived: true },
        { id: TAG_C, name: 'Enterprise', color: 'blue', archived: false },
      ],
    });
    data = new StoreTicketData({
      tickets,
      contacts,
      tagCatalogs: { findByProduct: (productId) => Promise.resolve(productId === PRODUCT ? Some(tags) : None) },
      companyTags: { tagsOf: (productId, companyId) => Promise.resolve(companyTags.get(`${productId}:${companyId}`) ?? []) },
      customFields: { catalogOf: (productId) => Promise.resolve(productId === PRODUCT ? catalog : []) },
    });
    await run(async () => {
      expectOk(await contacts.save(Contact.fromSnapshot({ id: CONTACT, version: 0, email: EMAIL, displayName: 'Jane Doe', companyId: COMPANY, identities: [], bouncedAddress: null, bounceClearedAt: null })));
    });
  });

  const stored = async (override: Partial<TicketSnapshot> = {}): Promise<TicketSnapshot> => {
    const snapshot = aTriageTicket({
      number: 'BIL-7',
      productId: PRODUCT,
      state: { type: 'PRODUCT', statusId: '00000000-0000-7000-8000-0000000000e9', statusCategory: 'OPEN', workflowVersion: 1 },
      contactId: CONTACT,
      contact: { companyId: COMPANY, displayName: 'Jane Doe', email: EMAIL },
      tagIds: [TAG_B, TAG_A],
      customFields: values,
      ...override,
    });
    await run(() => tickets.save(Ticket.fromSnapshot(snapshot)));
    return snapshot;
  };

  it('reads the current names of the ticket and company tags and the shared field values, with the contact e-mail replaced', async () => {
    const ticket = await stored();

    const read = await run(() => data.dataOf(ticket.id));

    expect(read.isSome() && read.unwrap()).toEqual({
      productId: PRODUCT,
      tags: ["Old [customer's e-mail]", 'Churn risk'],
      companyTags: ['Enterprise', 'Churn risk'],
      fields: [
        { key: 'plan', label: 'Plan', type: 'SELECT', text: 'Pro' },
        { key: 'site', label: 'Site', type: 'TEXT', text: "Las Condes, write to [customer's e-mail]" },
        { key: 'project', label: 'Project', type: 'SELECT', text: 'Tower A' },
        { key: 'urgent', label: 'Urgent', type: 'CHECKBOX', text: 'Yes' },
      ],
    });
    expect(JSON.stringify(read)).not.toMatch(/CANARY|jane\.canary/iu);
  });

  it('reads no company tags for a ticket whose customer has no company, and leaves out a tag the catalog no longer has', async () => {
    const ticket = await stored({ contact: { companyId: null, displayName: 'Jane Doe', email: EMAIL }, tagIds: ['00000000-0000-7000-8000-00000000aa09', TAG_A] });

    const read = await run(() => data.dataOf(ticket.id));

    expect(read.isSome() && read.unwrap()).toMatchObject({ tags: ['Churn risk'], companyTags: [] });
  });

  it('reads nothing for a ticket in triage and for one that does not exist', async () => {
    const ticket = await stored({ productId: null, state: { type: 'PENDING_TRIAGE' } });

    expect((await run(() => data.dataOf(ticket.id))).isNone()).toBe(true);
    expect((await run(() => data.dataOf('00000000-0000-7000-8000-0000000000e8'))).isNone()).toBe(true);
  });

  it('reads the catalog: every tag with whether it is archived, and only the fields an integration may receive, with the options of a STATIC one', async () => {
    const read = await run(() => data.catalogOf(PRODUCT));

    expect(read).toEqual({
      tags: [
        { id: TAG_A, name: 'Churn risk', archived: false },
        { id: TAG_B, name: `Old ${EMAIL}`, archived: true },
        { id: TAG_C, name: 'Enterprise', archived: false },
      ],
      fields: [
        { fieldId: FIELD_PLAN, key: 'plan', label: 'Plan', type: 'SELECT', archived: false, options: [{ value: 'pro', label: 'Pro' }, { value: 'free', label: 'Free' }] },
        { fieldId: FIELD_NOTE, key: 'site', label: 'Site', type: 'TEXT', archived: false },
        { fieldId: FIELD_HOST, key: 'project', label: 'Project', type: 'SELECT', archived: true },
        { fieldId: FIELD_URGENT, key: 'urgent', label: 'Urgent', type: 'CHECKBOX', archived: false },
      ],
    });
  });

  it('reads an empty catalog for an unknown product', async () => {
    expect(await run(() => data.catalogOf('00000000-0000-7000-8000-0000000000b9'))).toEqual({ tags: [], fields: [] });
  });
});
