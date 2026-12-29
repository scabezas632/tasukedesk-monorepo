import { afterEach, beforeEach, expect, vi } from 'vitest';
import { GrantKnowledgeRole } from '../../src/identity/application/grant-knowledge-role.js';
import { GrantProductRole } from '../../src/identity/application/grant-product-role.js';
import { RegisterAgent } from '../../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../../src/identity/identity.tokens.js';
import type { AgentTokenIssuer } from '../../src/identity/application/ports/agent-tokens.js';
import { AddTopic } from '../../src/products/application/add-topic.js';
import { captureLogs } from './log-capture.js';
import { expectOk } from './result.js';
import { TEST_TENANT_ID } from './tenant.js';
import { admin, adminOf, ticketingWorld } from './ticketing-world.js';
import type { Headers } from './ticketing-world.js';
import type { TestAppOptions } from './app.js';

const COLLECTIONS = ['articles', 'article_versions', 'article_images', 'article_images.files', 'article_images.chunks', 'article_videos', 'article_captions', 'article_readings', 'article_showings', 'courses', 'learning_paths', 'learning_progress', 'exams', 'exam_attempts', 'certificates', 'knowledge_settings', 'academy_portals'];

/** What the end-to-end tests of the academy share (ADR-0170): product A with a topic, who writes its articles in Dojo, who administers it, and the articles, published over HTTP. */
export function academyWorld(options: Pick<TestAppOptions, 'scheduler' | 'articleVideos' | 'captionGenerator' | 'apiPublicUrl' | 'customerPublicUrl' | 'academyPublicUrls'> = {}) {
  const w = ticketingWorld(options);
  const logs = captureLogs();
  const people = { editor: {} as Headers, boss: {} as Headers, topicId: '' };

  const tokenOf = async (agentId: string): Promise<Headers> => ({ Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` });
  const topic = async (name: string, parentTopicId: string | null = null, productId = w.productA): Promise<string> => expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(productId), productId, name, parentTopicId })).topicId;
  beforeEach(async () => {
    await Promise.all(COLLECTIONS.map((name) => w.connection.collection(name).deleteMany({})));
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Edith Editor' }));
    expectOk(await w.app.get(GrantKnowledgeRole).execute({ actor: admin, agentId, productId: w.productA, role: 'EDITOR' }));
    const { agentId: bossId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName: 'Boss Admin' }));
    expectOk(await w.app.get(GrantProductRole).execute({ actor: admin, agentId: bossId, productId: w.productA, role: 'PRODUCT_ADMIN' }));
    Object.assign(people, { editor: await tokenOf(agentId), boss: await tokenOf(bossId), topicId: await topic('Acceso') });
  });
  afterEach(() => void vi.restoreAllMocks());

  const settings = (who: Headers, method: 'get' | 'patch' = 'get') => w.as(w.http[method](`/v1/knowledge/products/${w.productA}/settings`), who);
  const drafted = async (overrides: object = {}): Promise<string> =>
    (
      (await w
        .as(w.http.post('/v1/knowledge/articles'), people.editor)
        .send({ productId: w.productA, title: 'Cambiar la clave', summary: 'Los pasos', text: 'Abre **tu perfil**', topicIds: [people.topicId], language: 'es', ...overrides })
        .expect(201)).body as { id: string }
    ).id;

  return {
    w,
    people: () => people,
    topic,
    settings,
    /** «Sugerir artículos en el widget» of product A. */
    turn: (on: boolean) => settings(people.boss, 'patch').send({ suggestsArticles: on }).expect(204),
    drafted,
    published: async (overrides: object = {}): Promise<string> => {
      const id = await drafted(overrides);
      await w.as(w.http.post(`/v1/knowledge/articles/${id}/publish`), people.editor).send({ expectedVersion: 1 }).expect(200);
      return id;
    },
    /**
     * That what a customer writes, which has `word` in it, is neither asked of the database while it runs, nor logged, nor kept anywhere but in the articles that say it. The first reading of
     * `articles` proves that the database was being watched.
     */
    leavesNoTrace: async (word: string, run: () => Promise<void>): Promise<void> => {
      const db = w.connection.db;
      if (db === undefined) throw new Error('Not connected');
      await db.command({ profile: 2 });
      logs.start();
      logs.expectLive();
      try {
        await run();
      } finally {
        await db.command({ profile: 0 });
      }
      const asked = await db.collection('system.profile').find({}).toArray();
      expect(asked.some((entry) => String(entry['ns']).endsWith('.articles'))).toBe(true);
      expect(JSON.stringify(asked.map((entry) => entry['command'] as unknown))).not.toContain(word);
      for (const line of logs.lines) expect(line).not.toContain(word);
      for (const { name } of await db.listCollections().toArray()) {
        if (!name.startsWith('system.') && !name.startsWith('article')) expect(JSON.stringify(await db.collection(name).find({}).toArray()), name).not.toContain(word);
      }
    },
  };
}
