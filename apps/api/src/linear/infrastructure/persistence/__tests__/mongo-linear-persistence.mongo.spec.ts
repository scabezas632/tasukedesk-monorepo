import { linearEventSchemas } from '@tasuke/contracts';
import type { Model } from 'mongoose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openTestDatabase } from '../../../../../test/support/mongo.js';
import type { TestDatabase } from '../../../../../test/support/mongo.js';
import { scoped, TEST_TENANT_ID } from '../../../../../test/support/tenant.js';
import { AggregateWriter } from '../../../../shared/infrastructure/persistence/aggregate-writer.js';
import { EventSchemaRegistry } from '../../../../shared/infrastructure/persistence/event-schema-registry.js';
import { MongoTransactionRunner } from '../../../../shared/infrastructure/persistence/mongo-transaction-runner.js';
import { OutboxMapper } from '../../../../shared/infrastructure/persistence/outbox.mapper.js';
import { OutboxSchema } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { toBinary } from '../../../../shared/infrastructure/persistence/uuid-binary.js';
import type { OutboxDoc } from '../../../../shared/infrastructure/persistence/outbox.schema.js';
import { LinearCommentLinkSchema } from '../linear-comment-link.schema.js';
import type { LinearCommentLinkDoc } from '../linear-comment-link.schema.js';
import { MongoLinearCommentLinkRepository } from '../mongo-linear-comment-link.repository.js';
import { LinearCommentRefusalSchema } from '../linear-comment-refusal.schema.js';
import type { LinearCommentRefusalDoc } from '../linear-comment-refusal.schema.js';
import { MongoLinearCommentRefusalRepository } from '../mongo-linear-comment-refusal.repository.js';
import { linearCommentRefusalRepositoryContract } from './linear-comment-refusal-persistence.contract.js';
import { LinearConnectionSchema } from '../linear-connection.schema.js';
import type { LinearConnectionDoc } from '../linear-connection.schema.js';
import { LinearConnectionAttemptSchema, MongoLinearConnectionAttemptStore } from '../mongo-linear-connection-attempt.store.js';
import type { LinearConnectionAttemptDoc } from '../mongo-linear-connection-attempt.store.js';
import { MongoLinearConnectionRepository } from '../mongo-linear-connection.repository.js';
import { LinearProductLinkSchema } from '../linear-product-link.schema.js';
import type { LinearProductLinkDoc } from '../linear-product-link.schema.js';
import { MongoLinearProductLinkRepository } from '../mongo-linear-product-link.repository.js';
import { LinearTicketIssueSchema } from '../linear-ticket-issue.schema.js';
import type { LinearTicketIssueDoc } from '../linear-ticket-issue.schema.js';
import { MongoLinearTicketIssueRepository } from '../mongo-linear-ticket-issue.repository.js';
import { linearCommentLinkRepositoryContract } from './linear-comment-link-persistence.contract.js';
import { linearProductLinkRepositoryContract } from './linear-product-link-persistence.contract.js';
import { linearTicketIssueRepositoryContract } from './linear-ticket-issue-persistence.contract.js';
import { linearConnectionAttemptStoreContract, linearConnectionRepositoryContract } from './linear-persistence.contract.js';

describe('Mongo Linear persistence (ADR-0124 §1)', () => {
  let db: TestDatabase;
  let connections: Model<LinearConnectionDoc>;
  let attempts: Model<LinearConnectionAttemptDoc>;
  let outbox: Model<OutboxDoc>;
  let links: Model<LinearProductLinkDoc>;
  let ticketIssues: Model<LinearTicketIssueDoc>;
  let ticketIssueRepository: MongoLinearTicketIssueRepository;
  let commentLinks: Model<LinearCommentLinkDoc>;
  let commentLinkRepository: MongoLinearCommentLinkRepository;
  let refusals: Model<LinearCommentRefusalDoc>;
  let refusalRepository: MongoLinearCommentRefusalRepository;
  let repository: MongoLinearConnectionRepository;
  let linkRepository: MongoLinearProductLinkRepository;
  let store: MongoLinearConnectionAttemptStore;

  beforeAll(async () => {
    db = await openTestDatabase();
    connections = db.connection.model<LinearConnectionDoc>('LinearConnection', LinearConnectionSchema);
    attempts = db.connection.model<LinearConnectionAttemptDoc>('LinearConnectionAttempt', LinearConnectionAttemptSchema);
    outbox = db.connection.model<OutboxDoc>('Outbox', OutboxSchema);
    links = db.connection.model<LinearProductLinkDoc>('LinearProductLink', LinearProductLinkSchema);
    ticketIssues = db.connection.model<LinearTicketIssueDoc>('LinearTicketIssue', LinearTicketIssueSchema);
    commentLinks = db.connection.model<LinearCommentLinkDoc>('LinearCommentLink', LinearCommentLinkSchema);
    refusals = db.connection.model<LinearCommentRefusalDoc>('LinearCommentRefusal', LinearCommentRefusalSchema);
    await Promise.all([connections.init(), attempts.init(), outbox.init(), links.init(), ticketIssues.init(), commentLinks.init(), refusals.init()]);
    const schemas = new EventSchemaRegistry();
    for (const [type, schema] of Object.entries(linearEventSchemas)) schemas.register(type, schema); // the real contracts
    repository = new MongoLinearConnectionRepository(scoped(connections), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    store = new MongoLinearConnectionAttemptStore(scoped(attempts));
    linkRepository = new MongoLinearProductLinkRepository(scoped(links), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    ticketIssueRepository = new MongoLinearTicketIssueRepository(scoped(ticketIssues), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    commentLinkRepository = new MongoLinearCommentLinkRepository(scoped(commentLinks), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
    refusalRepository = new MongoLinearCommentRefusalRepository(scoped(refusals), new AggregateWriter(new MongoTransactionRunner(db.connection), outbox, new OutboxMapper(schemas)));
  });
  afterAll(async () => {
    await db.close();
  });
  const reset = async (): Promise<void> => {
    await Promise.all([connections.deleteMany({}), attempts.deleteMany({}), outbox.deleteMany({}), links.deleteMany({}), ticketIssues.deleteMany({}), commentLinks.deleteMany({}), refusals.deleteMany({})]);
  };
  const events = async () => (await outbox.find().sort({ occurredAt: 1, _id: 1 }).lean()).map((row) => ({ type: row.type, payload: row.payload }));

  describe('MongoLinearConnectionRepository', () => {
    linearConnectionRepositoryContract(() => Promise.resolve({ repository, reset, events }));

    it('keeps one connection per organization with a unique index, and attempts with a TTL index', async () => {
      const connectionIndexes = await connections.collection.indexes();
      expect(connectionIndexes.find((index) => index.name === 'linear_connections_one_per_tenant')).toMatchObject({ key: { tenantId: 1 }, unique: true });
      const attemptIndexes = await attempts.collection.indexes();
      expect(attemptIndexes.find((index) => index.key['expiresAt'] === 1)).toMatchObject({ expireAfterSeconds: 0 });
    });

    it('refuses to read a stored connection whose status the model does not know, instead of acting on it', async () => {
      await reset();
      const now = new Date('2026-11-26T12:00:00.000Z');
      const raw: Record<string, unknown> = {
        _id: toBinary('00000000-0000-7000-8000-00000000c0c1'),
        tenantId: toBinary(TEST_TENANT_ID),
        version: 1,
        workspace: { id: 'org-1', name: 'Acme', urlKey: 'acme' },
        appActorId: 'app-user-1',
        accessToken: 'v1.sealed-access',
        refreshToken: 'v1.sealed-refresh',
        accessExpiresAt: now,
        status: 'PAUSED',
        connectedBy: null,
        connectedAt: now,
        revokedAt: null,
      };
      await connections.collection.insertOne(raw);

      await expect(repository.find()).rejects.toThrow(/corrupt/);
    });
  });

  describe('MongoLinearConnectionAttemptStore', () => {
    linearConnectionAttemptStoreContract(() => Promise.resolve({ store, reset }));
  });

  describe('MongoLinearProductLinkRepository', () => {
    linearProductLinkRepositoryContract(() => Promise.resolve({ repository: linkRepository, reset, events }));

    it('keeps one link per product of an organization with a unique index, and the ids as BSON UUIDs', async () => {
      const indexes = await links.collection.indexes();
      expect(indexes.find((index) => index.name === 'linear_product_links_one_per_product')).toMatchObject({ key: { tenantId: 1, productId: 1 }, unique: true });
    });

    it('refuses to read a stored link whose comment mode the model does not know, instead of acting on it', async () => {
      await reset();
      const now = new Date('2026-11-26T12:00:00.000Z');
      const raw: Record<string, unknown> = {
        _id: toBinary('00000000-0000-7000-8000-00000000c0d1'),
        tenantId: toBinary(TEST_TENANT_ID),
        version: 1,
        productId: toBinary('00000000-0000-7000-8000-0000000000a1'),
        workspaceId: 'org-1',
        team: { id: 'team-1', name: 'Engineering', key: 'ENG' },
        project: null,
        commentMode: 'SHOUT',
        publicMessages: false,
        internalNotes: false,
        statusesFromLinear: [],
        statusesToLinear: [],
        linkedAt: now,
        linkedBy: null,
        updatedAt: now,
        updatedBy: null,
      };
      await links.collection.insertOne(raw);

      await expect(linkRepository.findByProduct('00000000-0000-7000-8000-0000000000a1')).rejects.toThrow(/corrupt/);
    });
  });

  describe('MongoLinearTicketIssueRepository', () => {
    linearTicketIssueRepositoryContract(() => Promise.resolve({ repository: ticketIssueRepository, reset, events }));

    it('keeps one issue per ticket of an organization with a unique index', async () => {
      const indexes = await ticketIssues.collection.indexes();
      expect(indexes.find((index) => index.name === 'linear_ticket_issues_one_per_ticket')).toMatchObject({ key: { tenantId: 1, ticketId: 1 }, unique: true });
    });

    it('reads a link stored before a link could be detached (no detachedAt) as one that goes on: no migration', async () => {
      await reset();
      const now = new Date('2026-11-27T12:00:00.000Z');
      await ticketIssues.collection.insertOne({
        _id: toBinary('00000000-0000-7000-8000-00000000c0e2'),
        tenantId: toBinary(TEST_TENANT_ID),
        version: 2,
        ticketId: toBinary('00000000-0000-7000-8000-0000000000c1'),
        productId: toBinary('00000000-0000-7000-8000-0000000000a1'),
        workspaceId: 'org-1',
        teamId: 'team-1',
        projectId: null,
        linearIssueId: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
        identifier: 'ENG-1',
        url: 'https://linear.app/acme/issue/ENG-1',
        status: 'CREATED',
        requestedAt: now,
        requestedBy: null,
        createdAt: now,
      } as Record<string, unknown>);

      const issue = (await ticketIssueRepository.findByTicket('00000000-0000-7000-8000-0000000000c1')).unwrap();
      expect(issue.toSnapshot()).toMatchObject({ status: 'CREATED', detachedAt: null });
      expect(issue.created).toMatchObject({ identifier: 'ENG-1' });
    });

    it('refuses to read a stored issue whose status the model does not know, instead of acting on it', async () => {
      await reset();
      const now = new Date('2026-11-27T12:00:00.000Z');
      await ticketIssues.collection.insertOne({
        _id: toBinary('00000000-0000-7000-8000-00000000c0e1'),
        tenantId: toBinary(TEST_TENANT_ID),
        version: 1,
        ticketId: toBinary('00000000-0000-7000-8000-0000000000c1'),
        productId: toBinary('00000000-0000-7000-8000-0000000000a1'),
        workspaceId: 'org-1',
        teamId: 'team-1',
        projectId: null,
        linearIssueId: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
        identifier: null,
        url: null,
        status: 'LOST',
        requestedAt: now,
        requestedBy: null,
        createdAt: null,
      } as Record<string, unknown>);

      await expect(ticketIssueRepository.findByTicket('00000000-0000-7000-8000-0000000000c1')).rejects.toThrow(/corrupt/);
    });
  });

  describe('MongoLinearCommentRefusalRepository', () => {
    linearCommentRefusalRepositoryContract(() => Promise.resolve({ repository: refusalRepository, reset, events }));

    it('keeps one refusal per comment and per notice of an organization with unique indexes, and only ids', async () => {
      const indexes = await refusals.collection.indexes();
      expect(indexes).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ key: { tenantId: 1, linearCommentId: 1 }, unique: true }),
          expect.objectContaining({ key: { tenantId: 1, noticeCommentId: 1 }, unique: true }),
        ]),
      );
    });

    it('refuses to read a stored refusal whose reason or status the model does not know, or whose ids are not as it keeps them', async () => {
      await reset();
      const now = new Date('2026-11-27T12:00:00.000Z');
      const raw = (n: string, override: Record<string, unknown>): Record<string, unknown> => ({
        _id: toBinary(`00000000-0000-7000-8000-00000000c2f${n}`),
        tenantId: toBinary(TEST_TENANT_ID),
        version: 1,
        ticketId: toBinary('00000000-0000-7000-8000-0000000000c1'),
        productId: toBinary('00000000-0000-7000-8000-0000000000a1'),
        linearIssueId: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
        linearCommentId: `018f3a2b-7c4d-7e5f-8a6b-1c2d3e4f5a6${n}`,
        noticeCommentId: `6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9${n}`,
        reason: 'AUTHOR_UNMAPPED',
        status: 'PENDING',
        refusedAt: now,
        postedAt: null,
        ...override,
      });
      await refusals.collection.insertMany([raw('1', { reason: 'WHO_KNOWS' }), raw('2', { status: 'LOST' }), raw('3', { noticeCommentId: '00000000-0000-7000-8000-0000000000d3' }), raw('4', { status: 'POSTED' })]);

      for (const n of ['1', '2', '3', '4']) await expect(refusalRepository.findByLinearComment(`018f3a2b-7c4d-7e5f-8a6b-1c2d3e4f5a6${n}`)).rejects.toThrow(/corrupt/);
    });
  });

  describe('MongoLinearCommentLinkRepository', () => {
    linearCommentLinkRepositoryContract(() => Promise.resolve({ repository: commentLinkRepository, reset, events }));

    it('keeps one comment per message and one message per comment of an organization with unique indexes', async () => {
      const indexes = await commentLinks.collection.indexes();
      expect(indexes.find((index) => index.name === 'linear_comment_links_one_per_message')).toMatchObject({ key: { tenantId: 1, messageId: 1 }, unique: true });
      expect(indexes.find((index) => index.name === 'linear_comment_links_one_per_comment')).toMatchObject({ key: { tenantId: 1, linearCommentId: 1 }, unique: true });
      expect(indexes.find((index) => index.name === 'linear_comment_links_by_ticket')).toMatchObject({ key: { tenantId: 1, ticketId: 1 } });
    });

    it('refuses to read a stored link whose status or origin the model does not know, a posted one without its time, or a comment id that is no UUID v4', async () => {
      await reset();
      const now = new Date('2026-11-27T12:00:00.000Z');
      const raw = (status: string, origin: string, n: string, override: Record<string, unknown> = {}): Record<string, unknown> => ({
        _id: toBinary(`00000000-0000-7000-8000-00000000c0f${n}`),
        tenantId: toBinary(TEST_TENANT_ID),
        version: 1,
        ticketId: toBinary('00000000-0000-7000-8000-0000000000c1'),
        productId: toBinary('00000000-0000-7000-8000-0000000000a1'),
        messageId: toBinary(`00000000-0000-7000-8000-0000000000f${n}`),
        visibility: 'PUBLIC',
        origin,
        linearIssueId: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
        linearCommentId: `6a7b8c9d-0e1f-4a2b-8c3d-4e5f6a7b8c9${n}`,
        status,
        reservedAt: now,
        postedAt: null,
        ...override,
      });
      await commentLinks.collection.insertMany([
        raw('LOST', 'TASUKE', '1'),
        raw('PENDING', 'ELSEWHERE', '2'),
        raw('POSTED', 'TASUKE', '3'),
        raw('PENDING', 'TASUKE', '4', { linearCommentId: '00000000-0000-7000-8000-0000000000d4' }),
      ]);

      await expect(commentLinkRepository.findByMessage('00000000-0000-7000-8000-0000000000f1')).rejects.toThrow(/corrupt/);
      await expect(commentLinkRepository.findByMessage('00000000-0000-7000-8000-0000000000f2')).rejects.toThrow(/corrupt/);
      await expect(commentLinkRepository.findByMessage('00000000-0000-7000-8000-0000000000f3')).rejects.toThrow(/corrupt/);
      await expect(commentLinkRepository.findByMessage('00000000-0000-7000-8000-0000000000f4')).rejects.toThrow(/corrupt/);
    });

    it('reads an imported pair whose comment id Linear chose (no UUID v4), and refuses one whose comment id is no Linear id or not in lower case', async () => {
      await reset();
      const now = new Date('2026-11-27T12:00:00.000Z');
      const raw = (n: string, linearCommentId: string): Record<string, unknown> => ({
        _id: toBinary(`00000000-0000-7000-8000-00000000c1f${n}`),
        tenantId: toBinary(TEST_TENANT_ID),
        version: 1,
        ticketId: toBinary('00000000-0000-7000-8000-0000000000c1'),
        productId: toBinary('00000000-0000-7000-8000-0000000000a1'),
        messageId: toBinary(`00000000-0000-7000-8000-0000000000e${n}`),
        visibility: 'INTERNAL',
        origin: 'LINEAR',
        linearIssueId: '3f2b1c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d',
        linearCommentId,
        status: 'POSTED',
        reservedAt: now,
        postedAt: now,
      });
      await commentLinks.collection.insertMany([raw('1', '018f3a2b-7c4d-7e5f-8a6b-1c2d3e4f5a6b'), raw('2', 'not a linear id!'), raw('3', '018F3A2B-7C4D-7E5F-8A6B-1C2D3E4F5A6C')]);

      expect((await commentLinkRepository.findByMessage('00000000-0000-7000-8000-0000000000e1')).unwrap().origin).toBe('LINEAR');
      await expect(commentLinkRepository.findByMessage('00000000-0000-7000-8000-0000000000e2')).rejects.toThrow(/corrupt/);
      await expect(commentLinkRepository.findByMessage('00000000-0000-7000-8000-0000000000e3')).rejects.toThrow(/corrupt/);
    });
  });
});
