import { articleEditorsSchema, articleListSchema, articleSchema, articleVersionListSchema, knowledgeTopicListSchema, publishedArticleSchema } from '@tasuke/contracts';
import type { Article } from '@tasuke/contracts';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AgentTokenIssuer } from '../src/identity/application/ports/agent-tokens.js';
import { GrantKnowledgeRole } from '../src/identity/application/grant-knowledge-role.js';
import { RegisterAgent } from '../src/identity/application/register-agent.js';
import { AGENT_TOKENS } from '../src/identity/identity.tokens.js';
import { AddTopic } from '../src/products/application/add-topic.js';
import { DeleteTopic } from '../src/products/application/delete-topic.js';
import { GetTopicUsages } from '../src/products/application/get-topic-usages.js';
import { expectOk } from './support/result.js';
import { TEST_TENANT_ID } from './support/tenant.js';
import { UNKNOWN, admin, adminOf, ticketingWorld } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const TITLE = 'Canary article title';
const TEXT = 'Canary article **text**';

/** ADR-0170 §1, §9 through the real app: an article from its first draft to its versions, who does what, and what is left of it elsewhere. */
describe('the articles of Dojo through the app (ADR-0170 §1)', () => {
  const w = ticketingWorld();
  let author: Headers;
  let editor: Headers;
  let topicId = '';

  const somebody = async (displayName: string, role: 'AUTHOR' | 'EDITOR'): Promise<Headers> => {
    const { agentId } = expectOk(await w.app.get(RegisterAgent).execute({ actor: admin, displayName }));
    expectOk(await w.app.get(GrantKnowledgeRole).execute({ actor: admin, agentId, productId: w.productA, role }));
    return { Authorization: `Bearer ${(await w.app.get<AgentTokenIssuer>(AGENT_TOKENS).issue(agentId, TEST_TENANT_ID)).accessToken}` };
  };
  beforeEach(async () => {
    await Promise.all(['articles', 'article_versions', 'article_editors'].map((name) => w.connection.collection(name).deleteMany({})));
    author = await somebody('Wanda Writer', 'AUTHOR');
    editor = await somebody('Edith Editor', 'EDITOR');
    topicId = expectOk(await w.app.get(AddTopic).execute({ actor: adminOf(w.productA), productId: w.productA, name: 'Acceso' })).topicId;
  });

  const content = (overrides: object = {}) => ({ title: TITLE, summary: 'Los pasos', text: TEXT, topicIds: [topicId], language: 'es', ...overrides });
  const create = (who: Headers, overrides: object = {}) => w.as(w.http.post('/v1/knowledge/articles'), who).send({ productId: w.productA, ...content(overrides) });
  const read = (who: Headers, id: string) => w.as(w.http.get(`/v1/knowledge/articles/${id}`), who);
  const article = async (who: Headers, id: string): Promise<Article> => articleSchema.parse((await read(who, id).expect(200)).body);
  const act = (who: Headers, id: string, action: string, expectedVersion: number) => w.as(w.http.post(`/v1/knowledge/articles/${id}/${action}`), who).send({ expectedVersion });
  const save = (who: Headers, id: string, expectedVersion: number, overrides: object = {}) => w.as(w.http.put(`/v1/knowledge/articles/${id}/draft`), who).send({ ...content(overrides), expectedVersion });
  const created = async (overrides: object = {}): Promise<string> => ((await create(author, overrides).expect(201)).body as { id: string }).id;
  const list = async (who: Headers) => articleListSchema.parse((await w.as(w.http.get('/v1/knowledge/articles').query({ productId: w.productA }), who).expect(200)).body).items;

  it('goes from a draft to a published article with its versions, and its reader sees only what is published', async () => {
    const id = await created();
    await read(w.agent(w.ada), id).expect(404); // a reader of the product, by the role in Desk
    expect(await list(w.agent(w.ada))).toEqual([]);
    expect(w.problem(await act(author, id, 'publish', 1).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
    expect((await act(editor, id, 'publish', 1).expect(200)).body).toEqual({ version: 2 });

    expect((await save(author, id, 2, { title: 'Otro título' }).expect(200)).body).toEqual({ version: 3 });
    expect(await article(author, id)).toMatchObject({ version: 3, status: 'PUBLISHED', draft: { title: 'Otro título' }, published: { number: 1, content: content() }, updatedBy: { displayName: 'Wanda Writer' } });
    expect(await article(w.agent(w.ada), id)).toMatchObject({ draft: null, published: { content: { title: TITLE } }, updatedBy: { displayName: 'Edith Editor' } });
    expect(await list(w.agent(w.ada))).toMatchObject([{ id, title: TITLE, hasDraft: false }]);
    expect(await list(author)).toMatchObject([{ id, title: 'Otro título', hasDraft: true }]);

    await act(editor, id, 'publish', 3).expect(200);
    const versions = articleVersionListSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}/versions`), author).expect(200)).body).items;
    expect(versions).toMatchObject([{ number: 2, title: 'Otro título', publishedBy: { displayName: 'Edith Editor' } }, { number: 1, title: TITLE }]);
    const first = publishedArticleSchema.parse((await w.as(w.http.get(`/v1/knowledge/articles/${id}/versions/1`), author).expect(200)).body);
    expect(first).toMatchObject({ number: 1, content: content() });
    await w.as(w.http.get(`/v1/knowledge/articles/${id}/versions/9`), author).expect(404);
    await w.as(w.http.get(`/v1/knowledge/articles/${id}/versions/last`), author).expect(422);
    expect(w.problem(await w.as(w.http.get(`/v1/knowledge/articles/${id}/versions`), w.agent(w.ada)).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');

    await act(editor, id, 'archive', 4).expect(200);
    await read(w.agent(w.ada), id).expect(404);
    await act(editor, id, 'restore', 5).expect(200);
    expect(await article(author, id)).toMatchObject({ status: 'DRAFT', published: null, draft: { title: 'Otro título' } });
  });

  it('tells a reader nothing when a draft is saved or discarded', async () => {
    const id = await created();
    await act(editor, id, 'publish', 1).expect(200);
    const seen = async () => ({ article: await article(w.agent(w.ada), id), list: await list(w.agent(w.ada)) });
    const before = await seen();
    await save(author, id, 2, { title: 'Otro título' }).expect(200);
    expect(await seen()).toEqual(before);
    await act(author, id, 'discard-draft', 3).expect(200);
    expect(await seen()).toEqual(before);
    expect((await article(author, id)).version).toBe(4); // whoever writes names the real one in the next change
  });

  it('refuses to write over what somebody else saved, and says what is missing to publish', async () => {
    const id = await created({ summary: '', text: '', topicIds: [] });
    expect(w.problem(await act(editor, id, 'publish', 1).expect(422))).toMatchObject({ code: 'INVALID_ARTICLE', field: 'summary', reason: 'REQUIRED' });
    await save(author, id, 1).expect(200);
    expect(w.problem(await save(editor, id, 1, { title: 'Encima' }).expect(409)).code).toBe('CONCURRENT_MODIFICATION');
    expect((await article(author, id)).draft?.title).toBe(TITLE);
    expect(w.problem(await act(author, id, 'discard-draft', 2).expect(409)).code).toBe('ARTICLE_WITHOUT_CHANGES');
    expect(w.problem(await create(author, { topicIds: [UNKNOWN] }).expect(422)).code).toBe('INVALID_ARTICLE');
    await create(author, { status: 'PUBLISHED' }).expect(422);
  });

  it('is only for whoever has a role in Dojo or Desk: never a customer, an API key or an agent of another product', async () => {
    const id = await created();
    await read(await w.customer(), id).expect(401);
    await read(w.service(w.serviceKeyA), id).expect(401);
    await read(w.agent(w.bob), id).expect(404);
    for (const outsider of [w.agent(w.bob), w.agent(w.root)]) {
      expect(w.problem(await w.as(w.http.get('/v1/knowledge/articles').query({ productId: w.productA }), outsider).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
      await w.as(w.http.get(`/v1/knowledge/products/${w.productA}/topics`), outsider).expect(403);
    }
    expect(w.problem(await create(w.agent(w.ada)).expect(403)).code).toBe('ARTICLE_NOT_ALLOWED');
    await read(author, 'not-an-id').expect(404);
    const topics = knowledgeTopicListSchema.parse((await w.as(w.http.get(`/v1/knowledge/products/${w.productA}/topics`), author).expect(200)).body);
    expect(topics.items).toMatchObject([{ id: topicId, productId: w.productA, name: 'Acceso', archived: false }]);
  });

  it('says who else is editing, until they leave', async () => {
    const id = await created();
    const editing = async (who: Headers) => articleEditorsSchema.parse((await w.as(w.http.put(`/v1/knowledge/articles/${id}/editing`), who).expect(200)).body).others.map((person) => person.displayName);
    expect(await editing(author)).toEqual([]);
    expect(await editing(editor)).toEqual(['Wanda Writer']);
    await w.as(w.http.delete(`/v1/knowledge/articles/${id}/editing`), author).expect(204);
    expect(await editing(editor)).toEqual([]);
    await w.as(w.http.put(`/v1/knowledge/articles/${id}/editing`), w.agent(w.ada)).expect(404);
  });

  it('loses a deleted topic and keeps being published, and neither the events nor the audit trail hold what it says', async () => {
    const id = await created();
    await act(editor, id, 'publish', 1).expect(200);
    expect(expectOk(await w.app.get(GetTopicUsages).execute({ actor: adminOf(w.productA), topicId })).articles).toBe(1);
    expectOk(await w.app.get(DeleteTopic).execute({ actor: adminOf(w.productA), topicId }));
    expect(await article(author, id)).toMatchObject({ status: 'PUBLISHED', published: { content: { topicIds: [] } } });

    await w.dispatcher.drain();
    const audited = await w.connection.collection('audit_entries').find({ eventType: /^knowledge\./ }).toArray();
    expect(audited.map((entry) => entry['eventType'] as string).sort()).toEqual(['knowledge.article-created', 'knowledge.article-published', 'knowledge.article-updated']);
    const events = await w.connection.collection('outbox').find({ type: /^knowledge\./ }).toArray();
    for (const said of [JSON.stringify(audited), JSON.stringify(events)]) for (const secret of [TITLE, 'Canary article', 'Los pasos']) expect(said).not.toContain(secret);
  });
});
