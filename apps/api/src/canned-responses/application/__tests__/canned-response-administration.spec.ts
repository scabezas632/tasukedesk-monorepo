import { beforeEach, describe, expect, it } from 'vitest';
import { FakeCannedResponseProductDirectory, FakeCannedResponseTeamDirectory, FakeCannedResponseTopicDirectory } from '../../../../test/fakes/fake-canned-response-directories.js';
import { FakeAppLogger } from '../../../../test/fakes/fake-app-logger.js';
import { FakeCannedResponseFileStore } from '../../../../test/fakes/fake-canned-response-file.store.js';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { InMemoryCannedResponseAttachmentRepository } from '../../../../test/fakes/in-memory-canned-response-attachment.repository.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { InMemoryCannedResponseRepository } from '../../../../test/fakes/in-memory-canned-response.repository.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef, ProductRole } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import {
  CannedResponseArchivedError,
  CannedResponseLimitReachedError,
  CannedResponseNameTakenError,
  CannedResponseNotAllowedError,
  CannedResponseNotArchivedError,
  CannedResponseNotFoundError,
  InvalidCannedResponseError,
} from '../../domain/canned-response.errors.js';
import {
  CANNED_RESPONSE_ARCHIVED,
  CANNED_RESPONSE_CREATED,
  CANNED_RESPONSE_DELETED,
  CANNED_RESPONSE_RESTORED,
  CANNED_RESPONSE_UPDATED,
  CannedResponse,
  MAX_CANNED_RESPONSES,
} from '../../domain/canned-response.js';
import { ArchiveCannedResponse, CreateCannedResponse, DeleteCannedResponse, RestoreCannedResponse, UpdateCannedResponse } from '../canned-response-administration.js';
import type { CannedResponseAdministrationDeps, CreateCannedResponseCommand } from '../canned-response-administration.js';
import { CannedResponsePolicy } from '../canned-response.policy.js';
import { CannedResponseAttachment } from '../../domain/canned-response-attachment.js';
import { ScanStatus } from '../../../shared/kernel/attachment-file.js';

const PRODUCT = '00000000-0000-7000-8000-0000000000aa';
const OTHER_PRODUCT = '00000000-0000-7000-8000-0000000000ab';
const HELP_DESK = '00000000-0000-7000-8000-0000000000b1';
const BILLING = '00000000-0000-7000-8000-0000000000b2';
const FOREIGN_TEAM = '00000000-0000-7000-8000-0000000000b3';
const ADA = '00000000-0000-7000-8000-0000000000e1';
const GRACE = '00000000-0000-7000-8000-0000000000e2';
const TOPIC = '00000000-0000-7000-8000-0000000000c1';
const ARCHIVED_TOPIC = '00000000-0000-7000-8000-0000000000c2';

const agent = (role: ProductRole | null, teamIds: readonly string[] = [], agentId = ADA): ActorRef => ({
  type: 'AGENT',
  tenantId: TEST_TENANT_ID,
  agentId,
  tenantAdmin: false,
  memberships: role === null ? [] : [{ productId: PRODUCT, role }],
  teamIds,
});
const admin = agent('PRODUCT_ADMIN');
const helpDeskAgent = agent('AGENT', [HELP_DESK]);
const billingAgent = agent('AGENT', [BILLING], GRACE);
const foreignAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: GRACE, tenantAdmin: false, memberships: [{ productId: OTHER_PRODUCT, role: 'PRODUCT_ADMIN' }], teamIds: [] };

/** Ticketing's answer (ADR-0049 §4): the raster images a browser draws. */
const rasterImages = { showsInline: (type: string): boolean => ['png', 'jpeg', 'gif', 'webp'].includes(type) };

describe('quick reply administration (ADR-0080 §2, §6, §8)', () => {
  let replies: InMemoryCannedResponseRepository;
  let deps: CannedResponseAdministrationDeps;

  beforeEach(() => {
    replies = new InMemoryCannedResponseRepository();
    deps = {
      replies,
      teams: new FakeCannedResponseTeamDirectory()
        .add({ id: HELP_DESK, productId: PRODUCT, level: 1 })
        .add({ id: BILLING, productId: PRODUCT, level: 2 })
        .add({ id: FOREIGN_TEAM, productId: OTHER_PRODUCT, level: 1 }),
      topics: new FakeCannedResponseTopicDirectory().add(PRODUCT, TOPIC),
      products: new FakeCannedResponseProductDirectory().add(PRODUCT, 'Acme').add(OTHER_PRODUCT, 'Otro'),
      policy: new CannedResponsePolicy(),
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: new DefaultDomainContextFactory(new FakeClock(new Date('2026-10-22T12:00:00.000Z')), new FakeIdGenerator()),
      files: new InMemoryCannedResponseAttachmentRepository(),
      fileStore: new FakeCannedResponseFileStore(),
      fileLimits: { maxFiles: 10, maxTotalBytes: 18 * 1024 * 1024 },
      inlineImages: rasterImages,
      logger: new FakeAppLogger(),
    };
  });

  const command = (actor: ActorRef, overrides: Partial<CreateCannedResponseCommand> = {}): CreateCannedResponseCommand => ({
    actor,
    productId: PRODUCT,
    scope: 'TEAM',
    teamId: HELP_DESK,
    usage: 'ANY',
    title: 'Reembolso',
    shortcut: 'reembolso',
    topicIds: [TOPIC],
    text: 'Hola {{contact.firstName}}',
    ...overrides,
  });
  const create = async (actor: ActorRef, overrides: Partial<CreateCannedResponseCommand> = {}): Promise<string> =>
    expectOk(await new CreateCannedResponse(deps).execute(command(actor, overrides))).cannedResponseId;
  const content = { usage: 'INTERNAL_ONLY', title: 'Reembolso parcial', shortcut: null, topicIds: [], text: 'Nuevo {{ticket.number}}' } as const;

  describe('CreateCannedResponse', () => {
    it.each<[string, ActorRef, Partial<CreateCannedResponseCommand>]>([
      ['a product reply by the PRODUCT_ADMIN', admin, { scope: 'PRODUCT', teamId: undefined }],
      ['a team reply by an AGENT of the team', helpDeskAgent, {}],
      ['a specialist team reply by a member', billingAgent, { teamId: BILLING, usage: 'INTERNAL_ONLY' }],
      ['a team reply by the PRODUCT_ADMIN outside the team', admin, {}],
      ['a personal reply by any agent of the product', agent('AGENT'), { scope: 'PERSONAL', teamId: undefined }],
    ])('creates %s, with its event', async (_, actor, overrides) => {
      const id = await create(actor, overrides);
      expect((await replies.findById(id)).isSome()).toBe(true);
      expect(replies.outbox.map((event) => event.type)).toEqual([CANNED_RESPONSE_CREATED]);
    });

    it('makes the creator the owner of a personal reply', async () => {
      const id = await create(helpDeskAgent, { scope: 'PERSONAL', teamId: undefined });
      expect((await replies.findById(id)).unwrap().owner).toEqual({ scope: 'PERSONAL', agentId: ADA });
    });

    it('accepts the product id in any letter case', async () => {
      const id = await create(admin, { productId: PRODUCT.toUpperCase(), scope: 'PRODUCT' });
      expect((await replies.findById(id)).unwrap().productId).toBe(PRODUCT);
    });

    it.each<[string, ActorRef, Partial<CreateCannedResponseCommand>]>([
      ['a product reply by a SUPERVISOR', agent('SUPERVISOR'), { scope: 'PRODUCT' }],
      ['a team reply by an agent outside the team', agent('AGENT', [BILLING]), {}],
      ['a personal reply by an agent without a role in the product', agent(null), { scope: 'PERSONAL' }],
      ['anything by a product API key', { type: 'SERVICE', tenantId: TEST_TENANT_ID, productId: PRODUCT, apiKeyId: ADA, scopes: ['tickets:create'] }, { scope: 'PRODUCT' }],
    ])('refuses %s and writes nothing', async (_, actor, overrides) => {
      expectErr(await new CreateCannedResponse(deps).execute(command(actor, overrides)), CannedResponseNotAllowedError);
      expect(replies.outbox).toEqual([]);
    });

    it.each<[string, Partial<CreateCannedResponseCommand>, string]>([
      ['an unknown scope', { scope: 'GLOBAL' as never }, 'scope'],
      ['a team reply without a team', { teamId: undefined }, 'teamId'],
      ['a team of another product', { teamId: FOREIGN_TEAM }, 'teamId'],
      ['a team that does not exist', { teamId: '00000000-0000-7000-8000-0000000000bf' }, 'teamId'],
      ['an archived or unknown topic', { topicIds: [TOPIC, ARCHIVED_TOPIC] }, 'topicIds'],
      ['a field outside the allowed set', { text: '{{contact.email}}' }, 'text'],
    ])('refuses %s and writes nothing', async (_, overrides, field) => {
      const error = expectErr(await new CreateCannedResponse(deps).execute(command(admin, overrides)), InvalidCannedResponseError);
      expect(error.field).toBe(field);
      expect(replies.outbox).toEqual([]);
    });

    it('refuses a product the organization does not have, even to whoever holds a role naming it', async () => {
      const ghost = '00000000-0000-7000-8000-0000000000af';
      const ghostAdmin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: ADA, tenantAdmin: false, memberships: [{ productId: ghost, role: 'PRODUCT_ADMIN' }], teamIds: [] };
      const error = expectErr(await new CreateCannedResponse(deps).execute(command(ghostAdmin, { productId: ghost, scope: 'PRODUCT', topicIds: [] })), InvalidCannedResponseError);
      expect(error.field).toBe('productId');
      expect(replies.outbox).toEqual([]);
    });

    it('refuses a title or a shortcut another active reply of the team holds', async () => {
      await create(helpDeskAgent);
      expect(expectErr(await new CreateCannedResponse(deps).execute(command(helpDeskAgent, { title: ' REEMBOLSO ', shortcut: null })), CannedResponseNameTakenError).field).toBe('title');
      expect(expectErr(await new CreateCannedResponse(deps).execute(command(helpDeskAgent, { title: 'Otro' })), CannedResponseNameTakenError).field).toBe('shortcut');
      await create(helpDeskAgent, { scope: 'PERSONAL', teamId: undefined });
    });

    it.each([
      ['PRODUCT', { scope: 'PRODUCT' }],
      ['TEAM', {}],
      ['PERSONAL', { scope: 'PERSONAL' }],
    ] as const)('refuses a %s reply over the limit of its owner', async (scope, overrides) => {
      const owner = scope === 'PRODUCT' ? { scope: 'PRODUCT' as const } : scope === 'TEAM' ? { scope: 'TEAM' as const, teamId: HELP_DESK } : { scope: 'PERSONAL' as const, agentId: ADA };
      const ctx = deps.contexts.create({ actor: admin });
      for (let n = 0; n < MAX_CANNED_RESPONSES[scope]; n += 1) {
        const reply = expectOk(CannedResponse.create({ productId: PRODUCT, owner, usage: 'ANY', title: `R${n}`, shortcut: null, topicIds: [], text: 'x' }, ctx));
        expectOk(await replies.save(reply));
      }
      const error = expectErr(await new CreateCannedResponse(deps).execute(command(admin, { ...overrides, title: 'Una más', shortcut: null })), CannedResponseLimitReachedError);
      expect(error.limit).toBe(MAX_CANNED_RESPONSES[scope]);
    });
  });

  describe('UpdateCannedResponse', () => {
    it('lets a member of the team edit a team reply another member wrote', async () => {
      const id = await create(admin);
      expectOk(await new UpdateCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id, ...content }));
      expect((await replies.findById(id)).unwrap().toSnapshot()).toMatchObject(content);
      expect(replies.outbox.map((event) => event.type)).toEqual([CANNED_RESPONSE_CREATED, CANNED_RESPONSE_UPDATED]);
    });

    it('keeps its own title and shortcut when only the text changes', async () => {
      const id = await create(helpDeskAgent);
      expectOk(await new UpdateCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id, usage: 'ANY', title: 'Reembolso', shortcut: 'reembolso', topicIds: [TOPIC], text: 'Otro texto' }));
    });

    it('changes only the fields the command names, and clears the shortcut with null', async () => {
      const id = await create(helpDeskAgent);
      expectOk(await new UpdateCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id, title: 'Reembolso total' }));
      expect((await replies.findById(id)).unwrap().toSnapshot()).toMatchObject({ usage: 'ANY', title: 'Reembolso total', shortcut: 'reembolso', topicIds: [TOPIC], text: 'Hola {{contact.firstName}}' });
      expectOk(await new UpdateCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id, shortcut: null }));
      expect((await replies.findById(id)).unwrap().toSnapshot()).toMatchObject({ title: 'Reembolso total', shortcut: null });
      expectOk(await new UpdateCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id }));
      expect(replies.outbox.map((event) => event.type)).toEqual([CANNED_RESPONSE_CREATED, CANNED_RESPONSE_UPDATED, CANNED_RESPONSE_UPDATED]);
    });

    it('refuses a title another active reply of the owner holds', async () => {
      await create(helpDeskAgent, { title: 'Otro', shortcut: null });
      const id = await create(helpDeskAgent);
      expectErr(await new UpdateCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id, ...content, title: 'otro' }), CannedResponseNameTakenError);
    });

    it('refuses an unknown topic', async () => {
      const id = await create(helpDeskAgent);
      expectErr(await new UpdateCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id, ...content, topicIds: [ARCHIVED_TOPIC] }), InvalidCannedResponseError);
    });

    it('refuses an archived reply', async () => {
      const id = await create(helpDeskAgent);
      expectOk(await new ArchiveCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id }));
      expectErr(await new UpdateCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id, ...content }), CannedResponseArchivedError);
    });

    it('answers 403 to an agent who sees a product reply and may not manage it', async () => {
      const id = await create(admin, { scope: 'PRODUCT' });
      expectErr(await new UpdateCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id, ...content }), CannedResponseNotAllowedError);
    });

    it.each<[string, ActorRef, ActorRef, Partial<CreateCannedResponseCommand>]>([
      ['a team reply, to an agent outside the team', billingAgent, helpDeskAgent, {}],
      ['a personal reply, to its PRODUCT_ADMIN', agent('PRODUCT_ADMIN', [HELP_DESK], GRACE), helpDeskAgent, { scope: 'PERSONAL' }],
      ['a product reply, to an agent of another product', foreignAdmin, admin, { scope: 'PRODUCT' }],
    ])('answers not found for %s', async (_, actor, author, overrides) => {
      const id = await create(author, overrides);
      expectErr(await new UpdateCannedResponse(deps).execute({ actor, cannedResponseId: id, ...content }), CannedResponseNotFoundError);
    });

    describe('its text shows and names its own files inline (ADR-0087 §2, §6)', () => {
      const LOGO = '00000000-0000-7000-8000-000000000101';
      const GUIDE = '00000000-0000-7000-8000-000000000102';
      /** A team reply carrying its own files, as an upload leaves them: the reply lists each one and a row says what it is. */
      const withFiles = async (...rows: readonly { readonly id: string; readonly type: string; readonly scanStatus?: ScanStatus }[]): Promise<string> => {
        const id = await create(helpDeskAgent);
        const reply = (await replies.findById(id)).unwrap();
        const ctx = deps.contexts.create({ actor: helpDeskAgent });
        for (const row of rows) {
          expectOk(reply.attach({ id: row.id, size: 10 }, deps.fileLimits, ctx));
          await deps.files.add(
            CannedResponseAttachment.fromSnapshot({ id: row.id, cannedResponseId: id, filename: `${row.type}-file`, type: row.type, size: 10, sha256: 'a'.repeat(64), scanStatus: row.scanStatus ?? ScanStatus.CLEAN, uploadedBy: ADA, uploadedAt: new Date('2026-10-22T12:00:00.000Z') }),
          );
        }
        expectOk(await replies.save(reply));
        return id;
      };
      const update = (id: string, text: string) => new UpdateCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id, text });

      it('saves an inline raster image and a file named inline', async () => {
        const id = await withFiles({ id: LOGO, type: 'png' }, { id: GUIDE, type: 'pdf' });
        const text = `![logo](attachment:${LOGO}) Mirá la [guía](attachment:${GUIDE})`;
        expectOk(await update(id, text));
        expect((await replies.findById(id)).unwrap().toSnapshot().text).toBe(text);
      });

      it('refuses to show inline a file that is no raster image a browser draws, and saves nothing', async () => {
        const id = await withFiles({ id: GUIDE, type: 'pdf' });
        const before = replies.outbox.length;
        const error = expectErr(await update(id, `![guía](attachment:${GUIDE})`), InvalidCannedResponseError);
        expect(error.problemField).toEqual({ field: 'text', reason: 'ATTACHMENT_NOT_INLINE_IMAGE' });
        expect((await replies.findById(id)).unwrap().toSnapshot().text).toBe('Hola {{contact.firstName}}');
        expect(replies.outbox).toHaveLength(before);
      });

      it.each([ScanStatus.PENDING, ScanStatus.INFECTED])('refuses a reference to a file the scanner holds back (%s)', async (scanStatus) => {
        const id = await withFiles({ id: LOGO, type: 'png', scanStatus });
        const error = expectErr(await update(id, `![logo](attachment:${LOGO})`), InvalidCannedResponseError);
        expect(error.problemField).toEqual({ field: 'text', reason: 'ATTACHMENT_NOT_AVAILABLE' });
        expect(expectErr(await update(id, `[logo](attachment:${LOGO})`), InvalidCannedResponseError).reason).toBe('ATTACHMENT_NOT_AVAILABLE');
      });

      it('refuses a reference to a file of another reply', async () => {
        const other = await withFiles({ id: LOGO, type: 'png' });
        expect(other).toBeDefined();
        const id = await create(helpDeskAgent, { title: 'Otra', shortcut: null });
        expect(expectErr(await update(id, `![logo](attachment:${LOGO})`), InvalidCannedResponseError).reason).toBe('ATTACHMENT_NOT_LISTED');
      });
    });

    it('answers not found for an unknown id or a value that is not an id', async () => {
      for (const cannedResponseId of ['00000000-0000-7000-8000-0000000000ff', 'nope']) {
        expectErr(await new UpdateCannedResponse(deps).execute({ actor: admin, cannedResponseId, ...content }), CannedResponseNotFoundError);
      }
    });
  });

  describe('ArchiveCannedResponse, RestoreCannedResponse and DeleteCannedResponse', () => {
    it('archives, restores, archives and deletes a team reply, recording each change', async () => {
      const id = await create(helpDeskAgent);
      const input = { actor: helpDeskAgent, cannedResponseId: id };
      expectOk(await new ArchiveCannedResponse(deps).execute(input));
      expectOk(await new RestoreCannedResponse(deps).execute(input));
      expectErr(await new DeleteCannedResponse(deps).execute(input), CannedResponseNotArchivedError);
      expectOk(await new ArchiveCannedResponse(deps).execute(input));
      expectOk(await new DeleteCannedResponse(deps).execute(input));
      expect((await replies.findById(id)).isNone()).toBe(true);
      expect(replies.outbox.map((event) => event.type)).toEqual([CANNED_RESPONSE_CREATED, CANNED_RESPONSE_ARCHIVED, CANNED_RESPONSE_RESTORED, CANNED_RESPONSE_ARCHIVED, CANNED_RESPONSE_DELETED]);
    });

    it('lets the PRODUCT_ADMIN delete an archived team reply', async () => {
      const id = await create(helpDeskAgent);
      expectOk(await new ArchiveCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id }));
      expectOk(await new DeleteCannedResponse(deps).execute({ actor: admin, cannedResponseId: id }));
    });

    it('lets the owner delete a personal reply directly', async () => {
      const id = await create(helpDeskAgent, { scope: 'PERSONAL' });
      expectOk(await new DeleteCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id }));
      expect((await replies.findById(id)).isNone()).toBe(true);
    });

    it('refuses to restore a reply whose title another active reply took meanwhile', async () => {
      const id = await create(helpDeskAgent);
      expectOk(await new ArchiveCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id }));
      await create(helpDeskAgent);
      expectErr(await new RestoreCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id }), CannedResponseNameTakenError);
    });

    it('writes nothing for an archive of an archived reply', async () => {
      const id = await create(helpDeskAgent);
      expectOk(await new ArchiveCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id }));
      expectOk(await new ArchiveCannedResponse(deps).execute({ actor: helpDeskAgent, cannedResponseId: id }));
      expect(replies.outbox).toHaveLength(2);
    });

    it.each([
      ['archive', ArchiveCannedResponse],
      ['restore', RestoreCannedResponse],
      ['delete', DeleteCannedResponse],
    ] as const)('refuses to %s for an AGENT who only uses a product reply, and hides it from another product', async (_, UseCase) => {
      const id = await create(admin, { scope: 'PRODUCT' });
      expectErr(await new UseCase(deps).execute({ actor: helpDeskAgent, cannedResponseId: id }), CannedResponseNotAllowedError);
      expectErr(await new UseCase(deps).execute({ actor: agent(null), cannedResponseId: id }), CannedResponseNotFoundError);
    });
  });
});
