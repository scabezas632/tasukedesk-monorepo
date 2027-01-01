import { beforeEach, describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeContactTicketPresence } from '../../../../test/fakes/fake-contact-ticket-presence.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCompanyReader } from '../../../../test/in-memory/in-memory-company.reader.js';
import { InMemoryCompanyRepository } from '../../../../test/in-memory/in-memory-company.repository.js';
import { InMemoryContactReader } from '../../../../test/in-memory/in-memory-contact.reader.js';
import { InMemoryContactRepository } from '../../../../test/in-memory/in-memory-contact.repository.js';
import { officer } from '../../../../test/support/frozen-data.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { InvalidListQueryError } from '../../../shared/kernel/domain-error.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { FROZEN_PERSON } from '../../../shared/kernel/frozen-data.js';
import { None, Some } from '../../../shared/kernel/result.js';
import type { Option } from '../../../shared/kernel/result.js';
import { Company } from '../../domain/company.js';
import { Contact } from '../../domain/contact.js';
import { ContactNotFoundError } from '../../domain/contact.errors.js';
import { ContactReadPolicy } from '../contact-read.policy.js';
import { GetContact } from '../get-contact.js';
import { ListContacts } from '../list-contacts.js';
import type { HelpDeskDirectory } from '../ports/help-desk.directory.js';
import type { ContactListCriteria } from '../ports/contact.reader.js';

const A = '00000000-0000-7000-8000-0000000000aa';
const B = '00000000-0000-7000-8000-0000000000bb';
const HELP_DESK_A = '00000000-0000-7000-8000-0000000000d1';
const HELP_DESK_B = '00000000-0000-7000-8000-0000000000d2';
const BILLING_A = '00000000-0000-7000-8000-0000000000d3';

const agent = (memberships: Array<[string, ProductRole]>, teamIds: string[], tenantAdmin = false): ActorRef => ({
  type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: '00000000-0000-7000-8000-00000000ad01', tenantAdmin, memberships: memberships.map(([productId, role]) => ({ productId, role })), teamIds,
});
const HELP_DESK_AGENT = agent([[A, 'AGENT']], [HELP_DESK_A]);
const SPECIALIST = agent([[A, 'AGENT']], [BILLING_A]);
const SUPERVISOR = agent([[A, 'SUPERVISOR']], []);
const TENANT_ADMIN = agent([], [], true);

class StaticHelpDesks implements HelpDeskDirectory {
  readonly asked: string[] = [];
  helpDeskTeamOf(productId: string): Promise<Option<string>> {
    this.asked.push(productId);
    const team = ({ [A]: HELP_DESK_A, [B]: HELP_DESK_B } as Record<string, string>)[productId];
    return Promise.resolve(team === undefined ? None : Some(team));
  }
}

/** Records every page asked, so a test can say that nothing was read. */
class SpyContactReader extends InMemoryContactReader {
  readonly pages: ContactListCriteria[] = [];
  findByIdCalls = 0;
  override page(criteria: ContactListCriteria) {
    this.pages.push(criteria);
    return super.page(criteria);
  }
  override findById(id: string) {
    this.findByIdCalls += 1;
    return super.findById(id);
  }
}

/** ADR-0057: the directory of contacts, as the use cases answer it (`ListContacts`, `GetContact`). */
describe('reading contacts (ADR-0057)', () => {
  const contexts = new DefaultDomainContextFactory(new FakeClock(), new FakeIdGenerator());
  const ctx = contexts.create({ actor: { type: 'SYSTEM', tenantId: TEST_TENANT_ID, reason: 'seed' } });
  let contacts: InMemoryContactRepository;
  let companies: InMemoryCompanyRepository;
  let reader: SpyContactReader;
  let presence: FakeContactTicketPresence;
  let helpDesks: StaticHelpDesks;
  let list: ListContacts;
  let get: GetContact;

  beforeEach(() => {
    contacts = new InMemoryContactRepository();
    companies = new InMemoryCompanyRepository();
    reader = new SpyContactReader(contacts);
    presence = new FakeContactTicketPresence();
    helpDesks = new StaticHelpDesks();
    const policy = new ContactReadPolicy();
    list = new ListContacts(reader, new InMemoryCompanyReader(companies), helpDesks, policy);
    get = new GetContact(reader, new InMemoryCompanyReader(companies), presence, helpDesks, policy);
  });

  const seed = async (email: string, name: string, knownIn: string[], companyId: string | null = null): Promise<string> => {
    const contact = expectOk(Contact.create({ email, displayName: name, companyId }, ctx));
    expectOk(await contacts.save(contact));
    for (const productId of knownIn) await reader.markKnownIn(contact.id, productId);
    return contact.id;
  };
  const company = async (name: string): Promise<string> => {
    const created = expectOk(Company.create({ name }, ctx));
    expectOk(await companies.save(created));
    return created.id;
  };

  describe('ListContacts', () => {
    it('gives the help desk of a product the contacts it knows, with their address', async () => {
      const ana = await seed('ana@acme.example.com', 'Ana', [A]);
      await seed('bob@beta.example.com', 'Bob', [B]);
      const page = expectOk(await list.execute({ actor: HELP_DESK_AGENT }));
      expect(page).toEqual({ items: [{ id: ana, displayName: 'Ana', companyId: null, companyName: null, email: 'ana@acme.example.com' }], nextCursor: null });
    });

    it.each([
      ['a specialist', SPECIALIST],
      ['a SUPERVISOR outside the help desk', SUPERVISOR],
    ])('gives %s the same contacts WITHOUT the address: the field is absent', async (_, actor) => {
      const ana = await seed('ana@acme.example.com', 'Ana', [A]);
      const { items } = expectOk(await list.execute({ actor }));
      expect(items).toEqual([{ id: ana, displayName: 'Ana', companyId: null, companyName: null }]);
      expect(Object.keys(items[0] ?? {})).not.toContain('email');
      expect(JSON.stringify(items)).not.toContain('ana@acme');
    });

    it('gives the tenant admin without memberships nothing, and reads nothing (ADR-0017: the mark grants no personal data)', async () => {
      await seed('ana@acme.example.com', 'Ana', [A]);
      expect(expectOk(await list.execute({ actor: TENANT_ADMIN }))).toEqual({ items: [], nextCursor: null });
      expect(reader.pages).toEqual([]);
    });

    it('asks the store within the products of the agent only, and compares addresses only where the agent is help desk', async () => {
      await list.execute({ actor: agent([[A, 'AGENT'], [B, 'AGENT']], [HELP_DESK_B]), q: 'ana' });
      expect(reader.pages[0]).toMatchObject({ productIds: [A, B], emailProductIds: [B] });
    });

    it('lets the help desk search by the beginning of the address, within its products', async () => {
      const ana = await seed('ana.perez@acme.example.com', 'Zoe', [A]);
      await seed('ana.perez@beta.example.com', 'Yan', [B]);
      expect(expectOk(await list.execute({ actor: HELP_DESK_AGENT, q: 'ana.perez@' })).items.map((c) => c.id)).toEqual([ana]);
      expect(expectOk(await list.execute({ actor: HELP_DESK_AGENT, q: 'ana.pe' })).items.map((c) => c.id)).toEqual([ana]);
    });

    it('never compares an address for a specialist: a text with the shape of one answers an empty page whether the address exists or not, and reads nothing', async () => {
      await seed('ana.perez@acme.example.com', 'ana.perez@acme.example.com', [A]); // even a name that IS the address
      const existing = expectOk(await list.execute({ actor: SPECIALIST, q: 'ana.perez@acme.example.com' }));
      const missing = expectOk(await list.execute({ actor: SPECIALIST, q: 'nobody@acme.example.com' }));
      expect(existing).toEqual({ items: [], nextCursor: null });
      expect(missing).toEqual(existing);
      expect(reader.pages).toEqual([]);
      const plain = expectOk(await list.execute({ actor: SPECIALIST, q: 'ana.perez' })); // a text without @ compares the words of the name only
      expect(reader.pages[0]?.emailProductIds).toEqual([]);
      expect(plain.items).toHaveLength(1);
    });

    // R3 review (privacy): help desk in A and specialist in B. An address only B knows (or no product of theirs) must not be confirmable: the same answer as for an
    // address nobody has, after the same reads.
    it('gives an agent who is help desk in A and specialist in B no way to confirm an address only B knows', async () => {
      const mixed = agent([[A, 'AGENT'], [B, 'AGENT']], [HELP_DESK_A]);
      await seed('only.b@beta.example.com', 'Zed', [B]);
      await seed('nowhere@beta.example.com', 'Yan', []);
      const both = await seed('both@beta.example.com', 'Xia', [A, B]);
      const answers = [];
      for (const q of ['only.b@beta.example.com', 'only.b@', 'only.b', 'nowhere@beta.example.com', 'missing@beta.example.com']) {
        reader.pages.length = 0;
        answers.push(expectOk(await list.execute({ actor: mixed, q })));
        expect(reader.pages).toHaveLength(1);
        expect(reader.pages[0]).toMatchObject({ productIds: [A, B], emailProductIds: [A] }); // the address is compared within A only, whatever the text
      }
      for (const answer of answers) expect(answer).toEqual({ items: [], nextCursor: null });
      expect(expectOk(await list.execute({ actor: mixed, q: 'both@' })).items).toEqual([{ id: both, displayName: 'Xia', companyId: null, companyName: null, email: 'both@beta.example.com' }]);
    });

    it('lets a specialist search by name and by the name of a company', async () => {
      const acme = await company('Acme Construcciones');
      const ana = await seed('ana@acme.example.com', 'Ana Pérez', [A], acme);
      const bruno = await seed('bruno@beta.example.com', 'Bruno', [A]);
      expect(expectOk(await list.execute({ actor: SPECIALIST, q: 'perez' })).items.map((c) => c.id)).toEqual([ana]);
      expect(expectOk(await list.execute({ actor: SPECIALIST, q: 'acme con' })).items.map((c) => c.id)).toEqual([ana]);
      expect(expectOk(await list.execute({ actor: SPECIALIST, q: 'bru' })).items.map((c) => c.id)).toEqual([bruno]);
    });

    it('filters by company id, and pages with the cursor of the list', async () => {
      const acme = await company('Acme');
      const [first, second, third] = [await seed('a@acme.example.com', 'A', [A], acme), await seed('b@acme.example.com', 'B', [A], acme), await seed('c@acme.example.com', 'C', [A], acme)];
      await seed('d@beta.example.com', 'D', [A]);
      const page1 = expectOk(await list.execute({ actor: SPECIALIST, companyId: acme.toUpperCase(), limit: 2 }));
      expect(page1.items.map((c) => c.id)).toEqual([third, second]);
      const page2 = expectOk(await list.execute({ actor: SPECIALIST, companyId: acme, limit: 2, cursor: page1.nextCursor as string }));
      expect(page2).toEqual({ items: [{ id: first, displayName: 'A', companyId: acme, companyName: 'Acme' }], nextCursor: null });
      expect(expectOk(await list.execute({ actor: SPECIALIST, companyId: 'acme' })).items).toEqual([]);
    });

    it('names the company of each contact, asking the registry once per page', async () => {
      const acme = await company('Acme Construcciones');
      await seed('a@acme.example.com', 'A', [A], acme);
      await seed('b@acme.example.com', 'B', [A], acme);
      await seed('c@beta.example.com', 'C', [A]);
      const { items } = expectOk(await list.execute({ actor: SPECIALIST }));
      expect(items.map((c) => c.companyName)).toEqual([null, 'Acme Construcciones', 'Acme Construcciones']);
    });

    it('narrows to one product of the agent; a product they have no role in answers nothing, and a value that is not an id is a problem about the field', async () => {
      const both = agent([[A, 'AGENT'], [B, 'AGENT']], [BILLING_A]);
      const inA = await seed('a@acme.example.com', 'A', [A]);
      const inB = await seed('b@beta.example.com', 'B', [B]);
      expect(expectOk(await list.execute({ actor: both })).items.map((c) => c.id)).toEqual([inB, inA]);
      expect(expectOk(await list.execute({ actor: both, productId: B.toUpperCase() })).items.map((c) => c.id)).toEqual([inB]);
      expect(expectOk(await list.execute({ actor: SPECIALIST, productId: B })).items).toEqual([]);
      expect(expectErr(await list.execute({ actor: SPECIALIST, productId: 'product' }), InvalidListQueryError).field).toBe('productId');
    });

    it('refuses a limit or a cursor that is not one of the list, naming the field', async () => {
      expect(expectErr(await list.execute({ actor: HELP_DESK_AGENT, limit: 0 }), InvalidListQueryError).field).toBe('limit');
      expect(expectErr(await list.execute({ actor: HELP_DESK_AGENT, cursor: 'garbage' }), InvalidListQueryError).field).toBe('cursor');
    });
  });

  // ADR-0191 §5
  describe('with data that are frozen', () => {
    const freeze = async (contactId: string): Promise<void> => {
      const contact = (await contacts.findById(contactId)).unwrap();
      contact.freeze(ctx);
      expectOk(await contacts.save(contact));
    };
    const listed = async (actor: ActorRef, query: { readonly q?: string; readonly companyId?: string } = {}) => expectOk(await list.execute({ actor, ...query })).items;

    it('keeps the contact in the directory without saying whose it is, and shows it whole to the privacy officer', async () => {
      const acme = await company('Acme');
      const ana = await seed('ana@acme.example.com', 'Ana', [A], acme);
      await freeze(ana);
      const withheld = { id: ana, displayName: FROZEN_PERSON.displayName, companyId: null, companyName: null, frozenAt: ctx.now, contentWithheld: true };
      const whole = { id: ana, displayName: 'Ana', companyId: acme, companyName: 'Acme', email: 'ana@acme.example.com', frozenAt: ctx.now };

      expect([await listed(HELP_DESK_AGENT), await listed(SPECIALIST)]).toEqual([[withheld], [withheld]]);
      expect(expectOk(await get.execute({ actor: HELP_DESK_AGENT, contactId: ana }))).toEqual(withheld);
      expect(await listed(officer(HELP_DESK_AGENT))).toEqual([whole]);
      expect(expectOk(await get.execute({ actor: officer(HELP_DESK_AGENT), contactId: ana }))).toEqual(whole);
    });

    it('is not found by what is withheld: a name, an address nor a company', async () => {
      const acme = await company('Acme');
      const [ana, bob] = [await seed('ana@acme.example.com', 'Ana', [A], acme), await seed('bob@acme.example.com', 'Bob', [A], acme)];
      await freeze(ana);

      for (const query of [{ q: 'Ana' }, { q: 'ana@acme' }]) {
        expect(await listed(HELP_DESK_AGENT, query), query.q).toEqual([]);
        expect((await listed(officer(HELP_DESK_AGENT), query)).map(({ id }) => id), query.q).toEqual([ana]);
      }
      for (const query of [{ q: 'Acme' }, { companyId: acme }]) {
        expect((await listed(HELP_DESK_AGENT, query)).map(({ id }) => id)).toEqual([bob]);
        expect((await listed(officer(HELP_DESK_AGENT), query)).map(({ id }) => id)).toEqual([bob, ana]);
      }
    });
  });

  describe('GetContact', () => {
    it('answers the help desk the contact with its address, and a specialist or a SUPERVISOR without it', async () => {
      const ana = await seed('ana@acme.example.com', 'Ana', [A]);
      expect(expectOk(await get.execute({ actor: HELP_DESK_AGENT, contactId: ana.toUpperCase() }))).toEqual({ id: ana, displayName: 'Ana', companyId: null, companyName: null, email: 'ana@acme.example.com' });
      for (const actor of [SPECIALIST, SUPERVISOR]) {
        const view = expectOk(await get.execute({ actor, contactId: ana }));
        expect(view).toEqual({ id: ana, displayName: 'Ana', companyId: null, companyName: null });
        expect(Object.keys(view)).not.toContain('email');
      }
    });

    it('answers CONTACT_NOT_FOUND for a contact no product of the agent knows, as for one that does not exist: nothing tells them apart', async () => {
      const bob = await seed('bob@beta.example.com', 'Bob', [B]);
      const elsewhere = expectErr(await get.execute({ actor: HELP_DESK_AGENT, contactId: bob }), ContactNotFoundError);
      const missing = expectErr(await get.execute({ actor: HELP_DESK_AGENT, contactId: '00000000-0000-7000-8000-0000000000ff' }), ContactNotFoundError);
      expect(elsewhere.code).toBe(missing.code);
      expect(elsewhere.message).not.toContain('bob');
    });

    it('answers the tenant admin without memberships CONTACT_NOT_FOUND without reading anything', async () => {
      const ana = await seed('ana@acme.example.com', 'Ana', [A]);
      expectErr(await get.execute({ actor: TENANT_ADMIN, contactId: ana }), ContactNotFoundError);
      expect(reader.findByIdCalls).toBe(0);
    });

    it('answers CONTACT_NOT_FOUND for a value that is not an id, without reading it nor repeating it', async () => {
      const error = expectErr(await get.execute({ actor: HELP_DESK_AGENT, contactId: 'ana@acme.example.com' }), ContactNotFoundError);
      expect(error.message).not.toContain('ana@');
      expect(reader.findByIdCalls).toBe(0);
    });

    it('names the company of the contact', async () => {
      const acme = await company('Acme');
      const ana = await seed('ana@acme.example.com', 'Ana', [A], acme);
      expect(expectOk(await get.execute({ actor: SPECIALIST, contactId: ana }))).toEqual({ id: ana, displayName: 'Ana', companyId: acme, companyName: 'Acme' });
    });

    it('sees a contact whose ticket in the product the directory has not indexed yet: the tickets are asked', async () => {
      const ana = await seed('ana@acme.example.com', 'Ana', []);
      expectErr(await get.execute({ actor: HELP_DESK_AGENT, contactId: ana }), ContactNotFoundError);
      presence.add(ana, A);
      expect(expectOk(await get.execute({ actor: HELP_DESK_AGENT, contactId: ana })).email).toBe('ana@acme.example.com');
    });
  });
});
