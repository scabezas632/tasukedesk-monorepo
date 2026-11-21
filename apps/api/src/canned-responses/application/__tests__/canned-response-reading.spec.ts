import { beforeEach, describe, expect, it } from 'vitest';
import {
  FakeCannedResponseAgentDirectory,
  FakeCannedResponseAttachmentCopier,
  FakeCannedResponseHistory,
  FakeCannedResponseProductDirectory,
  FakeCannedResponseTargetDirectory,
  FakeCannedResponseTeamDirectory,
  FakeCannedResponseTopicDirectory,
} from '../../../../test/fakes/fake-canned-response-directories.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCannedResponseAttachmentRepository } from '../../../../test/fakes/in-memory-canned-response-attachment.repository.js';
import { InMemoryCannedResponseRepository } from '../../../../test/fakes/in-memory-canned-response.repository.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import { roleIn } from '../../../shared/kernel/actor-ref.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { ScanStatus } from '../../../shared/kernel/attachment-file.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import {
  CannedResponseArchivedError,
  CannedResponseInternalOnlyError,
  CannedResponseNotAllowedError,
  CannedResponseNotFoundError,
  CannedResponseTargetNotFoundError,
  InvalidCannedResponseQueryError,
} from '../../domain/canned-response.errors.js';
import { CannedResponse } from '../../domain/canned-response.js';
import { CannedResponseAttachment } from '../../domain/canned-response-attachment.js';
import type { CannedResponseOwner, CreateCannedResponseInput } from '../../domain/canned-response.js';
import { GetCannedResponseHistory, ListCannedResponses, ListOfferedCannedResponses, RenderCannedResponse } from '../canned-response-reading.js';
import type { CannedResponseReadingDeps, ListOfferedCannedResponsesCommand } from '../canned-response-reading.js';
import { CannedResponsePolicy } from '../canned-response.policy.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const BILLING = '00000000-0000-7000-8000-0000000000b2';
const FOREIGN_TEAM = '00000000-0000-7000-8000-0000000000b3';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const ROOT_TOPIC = '00000000-0000-7000-8000-0000000000c1';
const CHILD_TOPIC = '00000000-0000-7000-8000-0000000000c2';
const OTHER_TOPIC = '00000000-0000-7000-8000-0000000000c3';
const TICKET = '00000000-0000-7000-8000-0000000000d1';
const UNREAD_TICKET = '00000000-0000-7000-8000-0000000000d2';
const ESCALATION = '00000000-0000-7000-8000-0000000000f1';

const agent = (role: ProductRole | null, teamIds: readonly string[] = [], agentId = ADA, productId = PRODUCT): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId, role }],
  teamIds,
});
const ada = agent('AGENT', [HELP_DESK]);
const grace = agent('AGENT', [BILLING], GRACE);
const admin = agent('PRODUCT_ADMIN', [], '00000000-0000-7000-8000-0000000000e3');
const outsider = agent('PRODUCT_ADMIN', [FOREIGN_TEAM], '00000000-0000-7000-8000-0000000000e4', OTHER_PRODUCT);

const ticket = {
  ticketId: TICKET,
  productId: PRODUCT,
  ticketNumber: 'IBU-1042',
  topicId: CHILD_TOPIC,
  contactFirstName: 'Jane',
  // ADR-0118 §13: `plan` the customer sees, `project` only the agents do.
  customFields: { customer: { plan: 'Pro' }, internal: { plan: 'Pro', project: 'Las Condes' } },
};
const readsProduct = (actor: ActorRef): boolean => actor.type === 'AGENT' && roleIn(actor, PRODUCT).isSome();

describe('reading quick replies (ADR-0080 §3, §5, §6, §10)', () => {
  let replies: InMemoryCannedResponseRepository;
  let teams: FakeCannedResponseTeamDirectory;
  let history: FakeCannedResponseHistory;
  let files: InMemoryCannedResponseAttachmentRepository;
  let copier: FakeCannedResponseAttachmentCopier;
  let deps: CannedResponseReadingDeps;
  const contexts = new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-22T12:00:00.000Z')), new FakeIdGenerator());

  beforeEach(() => {
    replies = new InMemoryCannedResponseRepository();
    teams = new FakeCannedResponseTeamDirectory()
      .add({ id: HELP_DESK, productId: PRODUCT, level: 1, name: 'Mesa de ayuda' })
      .add({ id: BILLING, productId: PRODUCT, level: 2, name: 'Facturación' })
      .add({ id: FOREIGN_TEAM, productId: OTHER_PRODUCT, level: 1, name: 'Ajeno' });
    history = new FakeCannedResponseHistory();
    files = new InMemoryCannedResponseAttachmentRepository();
    copier = new FakeCannedResponseAttachmentCopier();
    deps = {
      replies,
      teams,
      topics: new FakeCannedResponseTopicDirectory().add(PRODUCT, ROOT_TOPIC, CHILD_TOPIC, OTHER_TOPIC).under(CHILD_TOPIC, ROOT_TOPIC).under(ROOT_TOPIC, null).under(OTHER_TOPIC, null),
      products: new FakeCannedResponseProductDirectory().add(PRODUCT, 'Acme'),
      agents: new FakeCannedResponseAgentDirectory().add(ADA, 'Ada Lovelace').add(GRACE, 'Grace Hopper'),
      targets: new FakeCannedResponseTargetDirectory().ticket(TICKET, ticket, readsProduct).ticket(UNREAD_TICKET, ticket, () => false).escalation(ESCALATION, ticket, (actor) => actor.type === 'AGENT' && actor.teamIds.includes(BILLING)),
      history,
      policy: new CannedResponsePolicy(),
      files,
      copier,
    };
  });

  const seed = async (owner: CannedResponseOwner, overrides: Partial<CreateCannedResponseInput> = {}): Promise<string> => {
    const actor = owner.scope === 'PERSONAL' ? agent('AGENT', [], owner.agentId) : admin;
    const reply = expectOk(CannedResponse.create({ productId: PRODUCT, owner, usage: 'ANY', title: 'Reembolso', shortcut: null, topicIds: [], text: 'Hola {{contact.firstName}}', ...overrides }, contexts.create({ actor })));
    expectOk(await replies.save(reply));
    return reply.id;
  };
  /** Gives the reply `cannedResponseId` one more file (its row and its place in the reply), as the upload would. */
  const attach = async (cannedResponseId: string, n: number, scanStatus: ScanStatus = ScanStatus.CLEAN, size = 100): Promise<string> => {
    const id = `00000000-0000-7000-8000-0000000001${String(n).padStart(2, '0')}`;
    const reply = (await replies.findById(cannedResponseId)).unwrap();
    expectOk(reply.attach({ id, size }, { maxFiles: 10, maxTotalBytes: 18 * 1024 * 1024 }, contexts.create({ actor: admin })));
    expectOk(await replies.save(reply));
    await files.add(CannedResponseAttachment.fromSnapshot({ id, cannedResponseId, filename: `Archivo ${n}.pdf`, type: 'pdf', size, sha256: 'a'.repeat(64), scanStatus, uploadedBy: ADA, uploadedAt: new Date('2026-10-22T12:00:00.000Z') }));
    return id;
  };
  const archive = async (id: string): Promise<void> => {
    const reply = (await replies.findById(id)).unwrap();
    expectOk(reply.archive(contexts.create({ actor: admin })));
    expectOk(await replies.save(reply));
  };

  describe('ListOfferedCannedResponses', () => {
    const offered = async (actor: ActorRef, overrides: Partial<ListOfferedCannedResponsesCommand> = {}) =>
      expectOk(await new ListOfferedCannedResponses(deps).execute({ actor, target: { ticketId: TICKET }, composer: 'CUSTOMER_REPLY', ...overrides }));
    const titles = async (actor: ActorRef, overrides: Partial<ListOfferedCannedResponsesCommand> = {}) => (await offered(actor, overrides)).map((item) => item.title);

    it('offers the product replies, those of the teams the agent belongs to and their own, with the topic of the ticket or an ancestor first', async () => {
      await seed({ scope: 'PRODUCT' }, { title: 'Producto B' });
      await seed({ scope: 'PRODUCT' }, { title: 'Producto A' });
      await seed({ scope: 'PRODUCT' }, { title: 'Producto con tema raíz', topicIds: [ROOT_TOPIC] });
      await seed({ scope: 'TEAM', teamId: HELP_DESK }, { title: 'Equipo' });
      await seed({ scope: 'TEAM', teamId: HELP_DESK }, { title: 'Equipo con otro tema', topicIds: [OTHER_TOPIC] });
      await seed({ scope: 'PERSONAL', agentId: ADA }, { title: 'Mía' });
      await seed({ scope: 'PERSONAL', agentId: ADA }, { title: 'Mía con tema', topicIds: [CHILD_TOPIC] });
      await seed({ scope: 'TEAM', teamId: BILLING }, { title: 'De Facturación' });
      await seed({ scope: 'PERSONAL', agentId: GRACE }, { title: 'De Grace' });
      await archive(await seed({ scope: 'PRODUCT' }, { title: 'Archivada' }));
      expect(await titles(ada)).toEqual(['Mía con tema', 'Producto con tema raíz', 'Mía', 'Equipo', 'Equipo con otro tema', 'Producto A', 'Producto B']);
    });

    it('says where each reply comes from: its scope and, for a team reply, the name of its team; and how many files it carries', async () => {
      const team = await seed({ scope: 'TEAM', teamId: HELP_DESK }, { title: 'Equipo', shortcut: 'equipo', topicIds: [ROOT_TOPIC] });
      const product = await seed({ scope: 'PRODUCT' }, { title: 'Producto' });
      expect(await offered(ada)).toEqual([
        { id: team, scope: 'TEAM', teamId: HELP_DESK, teamName: 'Mesa de ayuda', usage: 'ANY', title: 'Equipo', shortcut: 'equipo', topicIds: [ROOT_TOPIC], text: 'Hola {{contact.firstName}}', attachmentCount: 0, matchesTicketTopic: true },
        { id: product, scope: 'PRODUCT', teamId: null, teamName: null, usage: 'ANY', title: 'Producto', shortcut: null, topicIds: [], text: 'Hola {{contact.firstName}}', attachmentCount: 0, matchesTicketTopic: false },
      ]);
    });

    it('never offers an INTERNAL_ONLY reply to the reply to the customer, and offers it to the notes', async () => {
      await seed({ scope: 'PRODUCT' }, { title: 'Interna', usage: 'INTERNAL_ONLY' });
      await seed({ scope: 'PRODUCT' }, { title: 'Pública' });
      expect(await titles(ada)).toEqual(['Pública']);
      expect(await titles(ada, { composer: 'INTERNAL_NOTE' })).toEqual(['Interna', 'Pública']);
    });

    it('treats the replies of a specialist team as INTERNAL_ONLY by its CURRENT level, and offers them to the customer again once the team is the help desk', async () => {
      await seed({ scope: 'TEAM', teamId: BILLING }, { title: 'De Facturación' });
      const billingAndHelpDesk = agent('AGENT', [BILLING, HELP_DESK], GRACE);
      expect(await titles(billingAndHelpDesk)).toEqual([]);
      const inNotes = await offered(grace, { target: { escalationId: ESCALATION }, composer: 'ESCALATION_NOTE' });
      expect(inNotes.map((item) => [item.title, item.usage, item.teamName])).toEqual([['De Facturación', 'INTERNAL_ONLY', 'Facturación']]);
      teams.add({ id: BILLING, productId: PRODUCT, level: 1, name: 'Facturación' });
      expect((await offered(billingAndHelpDesk)).map((item) => [item.title, item.usage])).toEqual([['De Facturación', 'ANY']]);
    });

    it('does not offer the replies of a team to a PRODUCT_ADMIN outside it, who manages them but does not use them', async () => {
      await seed({ scope: 'TEAM', teamId: HELP_DESK }, { title: 'Equipo' });
      await seed({ scope: 'PRODUCT' }, { title: 'Producto' });
      expect(await titles(admin, { composer: 'INTERNAL_NOTE' })).toEqual(['Producto']);
    });

    it('searches the title, the shortcut and the text without letter case or accents, and filters by scope, team and topic', async () => {
      await seed({ scope: 'PRODUCT' }, { title: 'Devolución', shortcut: 'devolucion' });
      await seed({ scope: 'PRODUCT' }, { title: 'Saludo', text: 'Gracias por esperar, {{contact.firstName}}' });
      await seed({ scope: 'TEAM', teamId: HELP_DESK }, { title: 'Cierre', shortcut: 'cierre', topicIds: [OTHER_TOPIC] });
      await seed({ scope: 'PERSONAL', agentId: ADA }, { title: 'Mi saludo' });
      expect(await titles(ada, { search: 'DEVOLUCIÓN' })).toEqual(['Devolución']);
      expect(await titles(ada, { search: 'cierr' })).toEqual(['Cierre']);
      expect(await titles(ada, { search: 'esperar' })).toEqual(['Saludo']);
      expect(await titles(ada, { search: 'saludo' })).toEqual(['Mi saludo', 'Saludo']);
      expect(await titles(ada, { scope: 'PERSONAL' })).toEqual(['Mi saludo']);
      expect(await titles(ada, { scope: 'TEAM', teamId: HELP_DESK })).toEqual(['Cierre']);
      expect(await titles(ada, { teamId: BILLING })).toEqual([]);
      expect(await titles(ada, { topicId: OTHER_TOPIC })).toEqual(['Cierre']);
      expect(await titles(ada, { limit: 2 })).toEqual(['Mi saludo', 'Cierre']);
    });

    it('refuses a ticket or an escalation the agent does not read, and a composer that does not fit its target', async () => {
      const list = new ListOfferedCannedResponses(deps);
      expectErr(await list.execute({ actor: ada, target: { ticketId: UNREAD_TICKET }, composer: 'CUSTOMER_REPLY' }), CannedResponseTargetNotFoundError);
      expectErr(await list.execute({ actor: outsider, target: { ticketId: TICKET }, composer: 'INTERNAL_NOTE' }), CannedResponseTargetNotFoundError);
      expectErr(await list.execute({ actor: ada, target: { escalationId: ESCALATION }, composer: 'ESCALATION_NOTE' }), CannedResponseTargetNotFoundError);
      expect(expectErr(await list.execute({ actor: ada, target: { ticketId: TICKET }, composer: 'ESCALATION_NOTE' }), InvalidCannedResponseQueryError).field).toBe('composer');
      expectErr(await list.execute({ actor: grace, target: { escalationId: ESCALATION }, composer: 'CUSTOMER_REPLY' }), InvalidCannedResponseQueryError);
    });
  });

  describe('RenderCannedResponse', () => {
    const render = (actor: ActorRef, cannedResponseId: string, composer: 'CUSTOMER_REPLY' | 'INTERNAL_NOTE' | 'ESCALATION_NOTE' = 'CUSTOMER_REPLY', target: { ticketId: string } | { escalationId: string } = { ticketId: TICKET }) =>
      new RenderCannedResponse(deps).execute({ actor, cannedResponseId, target, composer });

    it('answers the text with its fields resolved for the ticket and the agent who inserts it', async () => {
      const id = await seed({ scope: 'PRODUCT' }, { text: 'Hola {{contact.firstName}}: tu caso {{ticket.number}} en {{product.name}}.\n{{agent.displayName}}' });
      expect(expectOk(await render(ada, id.toUpperCase()))).toEqual({ cannedResponseId: id, text: 'Hola Jane: tu caso IBU-1042 en Acme.\nAda Lovelace', textFormat: 'MARKDOWN', attachments: [], skipped: [] });
      expect(copier.calls).toEqual([]); // a reply without files copies nothing
    });

    it('fills the custom fields of the ticket: in a note every one the agents see, in a reply to the customer only those the customer sees (ADR-0118 §13, golden rule 1)', async () => {
      const id = await seed({ scope: 'PRODUCT' }, { text: 'Plan {{ticket.fields.plan}}, obra {{ ticket.fields.project }}, {{ticket.fields.unknown}}.' });
      expect(expectOk(await render(ada, id, 'INTERNAL_NOTE')).text).toBe('Plan Pro, obra Las Condes, .');
      expect(expectOk(await render(ada, id, 'CUSTOMER_REPLY')).text).toBe('Plan Pro, obra , .');
      expect(expectOk(await render(grace, id, 'ESCALATION_NOTE', { escalationId: ESCALATION })).text).toBe('Plan Pro, obra Las Condes, .');
    });

    it('copies each clean or unscanned file into a pending upload of the ticket for the agent, and holds back the pending and infected ones (ADR-0080 §7)', async () => {
      const id = await seed({ scope: 'PRODUCT' });
      const clean = await attach(id, 1, ScanStatus.CLEAN, 10);
      const pending = await attach(id, 2, ScanStatus.PENDING, 20);
      const unscanned = await attach(id, 3, ScanStatus.NOT_SCANNED, 30);
      await attach(id, 4, ScanStatus.INFECTED, 40);
      const rendered = expectOk(await render(ada, id));
      expect(rendered.attachments).toEqual([
        { id: `copy-of-${clean}`, fileName: 'Archivo 1.pdf', size: 10, scanStatus: 'CLEAN' },
        { id: `copy-of-${unscanned}`, fileName: 'Archivo 3.pdf', size: 30, scanStatus: 'NOT_SCANNED' },
      ]);
      expect(rendered.skipped).toEqual([
        { fileName: 'Archivo 2.pdf', reason: 'SCAN_PENDING' },
        { fileName: 'Archivo 4.pdf', reason: 'INFECTED' },
      ]);
      expect(copier.calls).toHaveLength(1);
      expect(copier.calls[0]).toMatchObject({ actor: ada, ticketId: TICKET });
      expect(copier.calls[0]?.files.map((file) => file.id)).toEqual([clean, unscanned]);
      expect(pending).toBeDefined();
    });

    it('copies the files of an INTERNAL_ONLY reply into an internal note', async () => {
      const id = await seed({ scope: 'PRODUCT' }, { usage: 'INTERNAL_ONLY' });
      const file = await attach(id, 1);
      expect(expectOk(await render(ada, id, 'INTERNAL_NOTE')).attachments.map((copy) => copy.id)).toEqual([`copy-of-${file}`]);
    });

    it('inserts only the text in an escalation note, which takes no files, and says which files were left out', async () => {
      const id = await seed({ scope: 'TEAM', teamId: BILLING }, { text: 'Revisado' });
      await attach(id, 1);
      const rendered = expectOk(await render(grace, id, 'ESCALATION_NOTE', { escalationId: ESCALATION }));
      expect(rendered).toMatchObject({ text: 'Revisado', attachments: [], skipped: [{ fileName: 'Archivo 1.pdf', reason: 'COMPOSER_WITHOUT_FILES' }] });
      expect(copier.calls).toEqual([]);
    });

    it('reports the files ticketing did not copy, with its reason', async () => {
      const id = await seed({ scope: 'PRODUCT' });
      const gone = await attach(id, 1);
      await attach(id, 2);
      copier.unavailable.add(gone);
      expect(expectOk(await render(ada, id)).skipped).toEqual([{ fileName: 'Archivo 1.pdf', reason: 'NOT_AVAILABLE' }]);
      copier.uploadAllowed = false;
      expect(expectOk(await render(ada, id))).toMatchObject({ attachments: [], skipped: [{ reason: 'UPLOAD_NOT_ALLOWED' }, { reason: 'UPLOAD_NOT_ALLOWED' }] });
    });

    describe('its markdown (ADR-0087 §6)', () => {
      /** Gives the reply a file of `type` and puts `text` (which may reference it as `{{file}}`) as its text, as an edit would. */
      const withFile = async (cannedResponseId: string, n: number, type: string, text: string, scanStatus: ScanStatus = ScanStatus.CLEAN): Promise<string> => {
        const fileId = await attach(cannedResponseId, n, scanStatus);
        const row = (await files.listOf([cannedResponseId])).find((file) => file.id === fileId)?.toSnapshot();
        if (row === undefined) throw new Error('no row');
        await files.remove([fileId]);
        await files.add(CannedResponseAttachment.fromSnapshot({ ...row, type, filename: `${type}-${n}` }));
        const reply = (await replies.findById(cannedResponseId)).unwrap();
        expectOk(reply.update({ ...reply.toSnapshot(), text: text.replaceAll('{{file}}', fileId) }, contexts.create({ actor: admin })));
        expectOk(await replies.save(reply));
        return fileId;
      };
      const rescan = async (cannedResponseId: string, scanStatus: ScanStatus): Promise<void> => {
        for (const file of await files.listOf([cannedResponseId])) {
          await files.remove([file.id]);
          await files.add(CannedResponseAttachment.fromSnapshot({ ...file.toSnapshot(), scanStatus }));
        }
      };

      it('inserts the values of the fields as literal text: a name with marks never formats nor links', async () => {
        deps = { ...deps, products: new FakeCannedResponseProductDirectory().add(PRODUCT, '**Acme** [x](https://evil.example)') };
        const id = await seed({ scope: 'PRODUCT' }, { text: 'Bienvenida a *{{product.name}}*' });
        expect(expectOk(await render(ada, id)).text).toBe('Bienvenida a *\\*\\*Acme\\*\\* \\[x\\](https://evil.example)*');
      });

      it('points the references of the text at the copies of its files in the ticket', async () => {
        const id = await seed({ scope: 'PRODUCT' });
        const logo = await withFile(id, 1, 'png', 'Hola ![logo](attachment:{{file}})');
        const rendered = expectOk(await render(ada, id));
        expect(rendered.text).toBe(`Hola ![logo](attachment:copy-of-${logo})`);
        expect(rendered.attachments.map((copy) => copy.id)).toEqual([`copy-of-${logo}`]);
      });

      it('turns the reference to a file ticketing did not copy into its text, so that the reply is not refused when it is sent', async () => {
        const id = await seed({ scope: 'PRODUCT' });
        const logo = await withFile(id, 1, 'png', 'Hola ![el logo](attachment:{{file}})');
        copier.unavailable.add(logo);
        expect(expectOk(await render(ada, id))).toMatchObject({ text: 'Hola el logo', attachments: [], skipped: [{ reason: 'NOT_AVAILABLE' }] });
      });

      it('turns the reference to a file the scanner holds back since into its name', async () => {
        const id = await seed({ scope: 'PRODUCT' });
        await withFile(id, 1, 'pdf', 'Mirá la [guía](attachment:{{file}})');
        await rescan(id, ScanStatus.INFECTED);
        expect(expectOk(await render(ada, id))).toMatchObject({ text: 'Mirá la guía', attachments: [], skipped: [{ reason: 'INFECTED' }] });
      });

      it('gives an escalation note the plain text of a reply whose field is empty, instead of failing on markdown that would not parse', async () => {
        deps = { ...deps, products: new FakeCannedResponseProductDirectory() };
        const id = await seed({ scope: 'TEAM', teamId: BILLING }, { text: '# {{product.name}}\n\nRevisado [{{product.name}}](https://status.example.com) `{{product.name}}`' });
        expect(expectOk(await render(grace, id, 'ESCALATION_NOTE', { escalationId: ESCALATION }))).toMatchObject({ text: 'Revisado https://status.example.com', textFormat: 'PLAIN' });
      });

      it('gives the copy of an image whose text is an empty field the name of its file, so that the reply is not refused when it is sent', async () => {
        deps = { ...deps, products: new FakeCannedResponseProductDirectory() };
        const id = await seed({ scope: 'PRODUCT' });
        const logo = await withFile(id, 1, 'png', '![{{product.name}}](attachment:{{file}})');
        expect(expectOk(await render(ada, id)).text).toBe(`![png-1](attachment:copy-of-${logo})`);
      });

      it('gives an escalation note, which is plain text and takes no files, the plain text of the reply', async () => {
        const id = await seed({ scope: 'TEAM', teamId: BILLING }, { text: 'Revisado' });
        await withFile(id, 1, 'pdf', '**Revisado** {{ticket.number}}: ver la [guía](attachment:{{file}}) y [el estado](https://status.example.com)');
        const rendered = expectOk(await render(grace, id, 'ESCALATION_NOTE', { escalationId: ESCALATION }));
        expect(rendered).toMatchObject({ text: 'Revisado IBU-1042: ver la guía y el estado <https://status.example.com>', textFormat: 'PLAIN', attachments: [] });
      });
    });

    it('resolves an escalation note on the origin ticket of the escalation', async () => {
      const id = await seed({ scope: 'TEAM', teamId: BILLING }, { text: 'Revisado {{ticket.number}}' });
      expect(expectOk(await render(grace, id, 'ESCALATION_NOTE', { escalationId: ESCALATION })).text).toBe('Revisado IBU-1042');
    });

    it('refuses to put an INTERNAL_ONLY reply, or one of a specialist team, in a reply to the customer, and puts it in a note', async () => {
      const internal = await seed({ scope: 'PRODUCT' }, { usage: 'INTERNAL_ONLY', title: 'Interna' });
      const billing = await seed({ scope: 'TEAM', teamId: BILLING }, { title: 'De Facturación' });
      const both = agent('AGENT', [BILLING, HELP_DESK], GRACE);
      expectErr(await render(ada, internal), CannedResponseInternalOnlyError);
      expectErr(await render(both, billing), CannedResponseInternalOnlyError);
      expectOk(await render(ada, internal, 'INTERNAL_NOTE'));
      expectOk(await render(both, billing, 'INTERNAL_NOTE'));
    });

    it('hides what the agent may not see or what belongs to another product, refuses what they see and may not use, and an archived reply', async () => {
      const foreign = expectOk(CannedResponse.create({ productId: OTHER_PRODUCT, owner: { scope: 'PRODUCT' }, usage: 'ANY', title: 'Ajena', shortcut: null, topicIds: [], text: 'x' }, contexts.create({ actor: outsider })));
      expectOk(await replies.save(foreign));
      const graces = await seed({ scope: 'PERSONAL', agentId: GRACE });
      const team = await seed({ scope: 'TEAM', teamId: HELP_DESK });
      const archived = await seed({ scope: 'PRODUCT' }, { title: 'Archivada' });
      await archive(archived);
      expectErr(await render(ada, foreign.id), CannedResponseNotFoundError);
      expectErr(await render(ada, graces), CannedResponseNotFoundError);
      expectErr(await render(ada, '00000000-0000-7000-8000-0000000000ff'), CannedResponseNotFoundError);
      expectErr(await render(ada, 'not-an-id'), CannedResponseNotFoundError);
      expectErr(await render(admin, team, 'INTERNAL_NOTE'), CannedResponseNotAllowedError);
      expectErr(await render(ada, archived), CannedResponseArchivedError);
      expectErr(await render(ada, team, 'CUSTOMER_REPLY', { ticketId: UNREAD_TICKET }), CannedResponseTargetNotFoundError);
      expectErr(await render(ada, team, 'ESCALATION_NOTE'), InvalidCannedResponseQueryError);
    });
  });

  describe('ListCannedResponses', () => {
    const list = (actor: ActorRef, scope: 'PRODUCT' | 'TEAM' | 'PERSONAL', overrides: { teamId?: string; includeArchived?: boolean; productId?: string } = {}) =>
      new ListCannedResponses(deps).execute({ actor, productId: PRODUCT, scope, ...overrides });

    it('lists the replies of one owner, the archived ones on request, the active ones first, each with its stored and its effective usage', async () => {
      const b = await seed({ scope: 'TEAM', teamId: BILLING }, { title: 'B' });
      const a = await seed({ scope: 'TEAM', teamId: BILLING }, { title: 'A', usage: 'INTERNAL_ONLY' });
      const archived = await seed({ scope: 'TEAM', teamId: BILLING }, { title: 'Archivada' });
      await archive(archived);
      await seed({ scope: 'TEAM', teamId: HELP_DESK }, { title: 'Otra' });
      expect(expectOk(await list(grace, 'TEAM', { teamId: BILLING })).map((item) => [item.id, item.status])).toEqual([[a, 'ACTIVE'], [b, 'ACTIVE']]);
      const all = expectOk(await list(admin, 'TEAM', { teamId: BILLING, includeArchived: true }));
      expect(all.map((item) => item.id)).toEqual([a, b, archived]);
      expect(all[1]).toMatchObject({ scope: 'TEAM', teamId: BILLING, usage: 'ANY', effectiveUsage: 'INTERNAL_ONLY', status: 'ACTIVE', attachmentCount: 0 });
    });

    it('lists the own files of each reply: id, name, size and scan result, in the order they were added', async () => {
      const id = await seed({ scope: 'PRODUCT' });
      const first = await attach(id, 1, ScanStatus.CLEAN, 10);
      const second = await attach(id, 2, ScanStatus.INFECTED, 20);
      const [item] = expectOk(await list(ada, 'PRODUCT'));
      expect(item).toMatchObject({
        attachmentCount: 2,
        attachments: [
          { id: first, fileName: 'Archivo 1.pdf', size: 10, scanStatus: 'CLEAN' },
          { id: second, fileName: 'Archivo 2.pdf', size: 20, scanStatus: 'INFECTED' },
        ],
      });
    });

    it('lists product replies to every agent of the product and personal ones to their owner only', async () => {
      await seed({ scope: 'PRODUCT' }, { title: 'Producto' });
      await seed({ scope: 'PERSONAL', agentId: ADA }, { title: 'Mía' });
      await seed({ scope: 'PERSONAL', agentId: GRACE }, { title: 'De Grace' });
      expect(expectOk(await list(ada, 'PRODUCT')).map((item) => item.title)).toEqual(['Producto']);
      expect(expectOk(await list(ada, 'PERSONAL')).map((item) => item.title)).toEqual(['Mía']);
      expect(expectOk(await list(admin, 'PERSONAL'))).toEqual([]);
    });

    it('refuses who may not see the scope, and a team that is missing or not of the product', async () => {
      expectErr(await list(ada, 'TEAM', { teamId: BILLING }), CannedResponseNotAllowedError);
      expectErr(await list(outsider, 'PRODUCT'), CannedResponseNotAllowedError);
      expectErr(await list(agent(null), 'PERSONAL'), CannedResponseNotAllowedError);
      expect(expectErr(await list(admin, 'TEAM'), InvalidCannedResponseQueryError)).toMatchObject({ field: 'teamId', reason: 'REQUIRED' });
      expect(expectErr(await list(admin, 'TEAM', { teamId: FOREIGN_TEAM }), InvalidCannedResponseQueryError)).toMatchObject({ field: 'teamId', reason: 'INVALID' });
      expect(expectErr(await list(admin, 'TEAM', { teamId: 'not-an-id' }), InvalidCannedResponseQueryError)).toMatchObject({ field: 'teamId', reason: 'INVALID' });
    });
  });

  describe('GetCannedResponseHistory', () => {
    const entry = (change: 'CREATED' | 'UPDATED', minute: number) => ({ change, actor: { type: 'AGENT' as const, id: ADA }, occurredAt: new Date(`2026-10-22T12:0${minute}:00.000Z`) });

    it('answers who changed a product or team reply and when, newest first, to whoever manages it', async () => {
      const id = await seed({ scope: 'TEAM', teamId: HELP_DESK });
      history.add(id, entry('UPDATED', 2), entry('CREATED', 1));
      const expected = [entry('UPDATED', 2), entry('CREATED', 1)];
      expect(expectOk(await new GetCannedResponseHistory(deps).execute({ actor: ada, cannedResponseId: id }))).toEqual(expected);
      expect(expectOk(await new GetCannedResponseHistory(deps).execute({ actor: admin, cannedResponseId: id }))).toEqual(expected);
    });

    it('answers no history for a personal reply, which is never audited', async () => {
      const id = await seed({ scope: 'PERSONAL', agentId: ADA });
      history.add(id, entry('CREATED', 1));
      expect(expectOk(await new GetCannedResponseHistory(deps).execute({ actor: ada, cannedResponseId: id }))).toEqual([]);
    });

    it('hides the history from who may not see the reply and refuses who sees it without managing it', async () => {
      const product = await seed({ scope: 'PRODUCT' });
      const personal = await seed({ scope: 'PERSONAL', agentId: GRACE });
      const get = new GetCannedResponseHistory(deps);
      expectErr(await get.execute({ actor: ada, cannedResponseId: product }), CannedResponseNotAllowedError);
      expectErr(await get.execute({ actor: outsider, cannedResponseId: product }), CannedResponseNotFoundError);
      expectErr(await get.execute({ actor: ada, cannedResponseId: personal }), CannedResponseNotFoundError);
      expectErr(await get.execute({ actor: ada, cannedResponseId: 'not-an-id' }), CannedResponseNotFoundError);
    });
  });
});
