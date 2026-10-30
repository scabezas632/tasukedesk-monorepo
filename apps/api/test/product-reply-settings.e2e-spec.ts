import { replySettingsSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import type { Headers } from './support/ticketing-world.js';

const SIGNATURE = '{{agent.displayName}}\n{{team.name}} · {{product.name}}';

/** The reply settings of a product through the real app (ADR-0008, ADR-0048 §8): read by its agents, replaced by its PRODUCT_ADMIN, audited without their content. */
describe('products through the app: /v1/products/:productId/reply-settings', () => {
  const world = configurationWorld();
  const { w } = world;
  const read = (who: Headers, id: string) => w.as(w.http.get(`/v1/products/${id}/reply-settings`), who);
  const configure = (who: Headers, id: string, body: unknown) => w.as(w.http.put(`/v1/products/${id}/reply-settings`), who).send(body as object);
  const settings = { undoWindowSeconds: 30, senderName: 'PRODUCT_ONLY', signature: SIGNATURE, customerLanguage: 'en', quoteMode: 'LAST_CUSTOMER_MESSAGE' };

  it('answers the defaults to any agent of the product until its PRODUCT_ADMIN configures them, then what was configured', async () => {
    expect(replySettingsSchema.parse((await read(w.agent(w.ada), w.productA).expect(200)).body)).toEqual({ undoWindowSeconds: 10, senderName: 'AGENT_AND_PRODUCT', signature: null, customerLanguage: 'es', quoteMode: 'NONE' });

    const admin = await world.productAdminOf(w.productA);
    await configure(admin, w.productA, settings).expect(204);

    expect((await read(w.agent(w.ada), w.productA).expect(200)).body).toEqual(settings);
    await w.dispatcher.drain();
    const entries = (await w.audit.listByAggregate('Product', w.productA)).filter((e) => e.eventType === 'products.reply-settings-configured');
    expect(entries.map((e) => e.facts)).toEqual([{ productId: w.productA }]);
    expect(JSON.stringify(await w.connection.collection('outbox').find().toArray())).not.toContain('agent.displayName');
  });

  it('keeps the quote mode when a client that predates it leaves it out (ADR-0073 §3)', async () => {
    const admin = await world.productAdminOf(w.productA);
    await configure(admin, w.productA, settings).expect(204);
    const older = { undoWindowSeconds: 5, senderName: settings.senderName, signature: settings.signature, customerLanguage: settings.customerLanguage };
    await configure(admin, w.productA, older).expect(204);
    expect((await read(w.agent(w.ada), w.productA).expect(200)).body).toEqual({ ...settings, undoWindowSeconds: 5 });
  });

  it('is the PRODUCT_ADMIN\'s to change: an AGENT and a SUPERVISOR get a 403 and nothing changes', async () => {
    for (const who of [w.ada, w.sam]) expect(w.problem(await configure(w.agent(who), w.productA, settings).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    expect(await w.connection.collection('products').findOne({ _id: toBinary(w.productA) })).toMatchObject({ replySettings: null });
  });

  it.each([
    ['the agent e-mail as a smart field', { signature: 'Write me at {{agent.email}}' }, 422, 'INVALID_REPLY_SETTINGS'],
    ['a window over a minute', { undoWindowSeconds: 61 }, 422, 'VALIDATION_FAILED'],
    ['an unknown sender name option', { senderName: 'AGENT_ONLY' }, 422, 'VALIDATION_FAILED'],
    ['an unknown quote mode', { quoteMode: 'EVERY_MESSAGE' }, 422, 'VALIDATION_FAILED'],
    ['a field the settings do not have', { replyTo: 'x@example.test' }, 422, 'VALIDATION_FAILED'],
  ])('refuses %s, never repeating the value', async (_, change, status, code) => {
    const res = await configure(await world.productAdminOf(w.productA), w.productA, { ...settings, ...change }).expect(status);
    expect(w.problem(res).code).toBe(code);
    expect(JSON.stringify(res.body)).not.toContain('agent.email');
  });

  // ADR-0087 §1, §2, §5: the signature is markdown of the subset, up to 2,000 characters; what is outside it is refused naming a fixed reason, never the text.
  it('keeps a markdown signature of up to 2,000 characters as it was written', async () => {
    const admin = await world.productAdminOf(w.productA);
    const markdown = '**{{agent.displayName}}**\n*{{team.name}}* · [Acme](https://acme.example)\n- Ticket {{ticket.number}}';
    await configure(admin, w.productA, { ...settings, signature: markdown }).expect(204);
    expect(replySettingsSchema.parse((await read(w.agent(w.ada), w.productA).expect(200)).body).signature).toBe(markdown);
    await configure(admin, w.productA, { ...settings, signature: 'x'.repeat(2000) }).expect(204);
    expect(w.problem(await configure(admin, w.productA, { ...settings, signature: 'x'.repeat(2001) }).expect(422)).code).toBe('VALIDATION_FAILED');
  });

  it.each([
    ['HTML', '<b>{{agent.displayName}}</b> secret-canary', 'HTML_NOT_ALLOWED'],
    ['a link that is not https', '[web](http://secret-canary.example)', 'LINK_SCHEME_NOT_ALLOWED'],
    ['a remote image', '![logo](https://secret-canary.example/logo.png)', 'IMAGE_SOURCE_NOT_ALLOWED'],
    ['a smart field in a link address', '[t](https://acme.example/{{ticket.number}}?secret-canary)', 'FIELD_OUTSIDE_TEXT'],
  ])('refuses a signature with %s, naming the reason and never the text', async (_, signature, reason) => {
    const res = await configure(await world.productAdminOf(w.productA), w.productA, { ...settings, signature }).expect(422);
    expect(w.problem(res)).toMatchObject({ code: 'INVALID_REPLY_SETTINGS', field: 'signature', reason });
    expect(JSON.stringify(res.body)).not.toContain('secret-canary');
  });

  it('tells an agent of another product that it may not read them, and refuses a customer token or no credentials at the door', async () => {
    expect(w.problem(await read(w.agent(w.bob), w.productA).expect(403)).code).toBe('PRODUCT_ADMINISTRATION_NOT_ALLOWED');
    await read(await w.customer(), w.productA).expect(401);
    await w.http.put(`/v1/products/${w.productA}/reply-settings`).send(settings).expect(401);
  });
});
