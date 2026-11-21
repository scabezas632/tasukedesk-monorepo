import { customFieldCreatedSchema, ticketViewSchema } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { toBinary } from '../src/shared/infrastructure/persistence/uuid-binary.js';
import { configurationWorld } from './support/configuration-world.js';
import { SECRET_BODY } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

const SECRET_VALUE = 'Canary project the customer typed';
const SECRET_REASON = 'Canary reason: the customer wrote to the wrong product';

/**
 * A move or a split to another product through the real app carries the custom field values the destination's catalog takes (ADR-0118 §11, Q10): the same key,
 * type and fill (for an option, one B offers, with B's label), under the destination's field; the rest stay on the original only, and no event names a
 * value (golden rule 7).
 */
describe('custom field values through a move and a split to another product (ADR-0118 §11)', () => {
  const world = configurationWorld();
  const { w } = world;

  const addField = async (productId: string, admin: Headers, body: object): Promise<string> =>
    customFieldCreatedSchema.parse((await w.as(w.http.post(`/v1/products/${productId}/custom-fields`), admin).send(body).expect(201)).body).id;
  const platform = { key: 'platform', label: 'Plataforma', type: 'SELECT', options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'App móvil' }] };
  /** A asks for the project, the platform and a version; B has the project and the platform too, but its version is a NUMBER. */
  const catalogs = async () => {
    const [adminA, adminB] = [await world.productAdminOf(w.productA), await world.productAdminOf(w.productB)];
    await addField(w.productA, adminA, { key: 'project', label: 'Obra', type: 'TEXT' });
    await addField(w.productA, adminA, platform);
    await addField(w.productA, adminA, { key: 'version', label: 'Versión', type: 'TEXT' });
    const project = await addField(w.productB, adminB, { key: 'project', label: 'Proyecto', type: 'TEXT' });
    const platformB = await addField(w.productB, adminB, { ...platform, options: [{ value: 'web', label: 'Web' }, { value: 'app', label: 'Aplicación' }] }); // B names the option its own way
    await addField(w.productB, adminB, { key: 'version', label: 'Versión', type: 'NUMBER' });
    return { project, platform: platformB };
  };
  const openWithValues = async (): Promise<string> =>
    ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY, customFields: { project: SECRET_VALUE, platform: 'app', version: '4.2' } }).expect(201)).body as { id: string }).id;
  const keysOf = async (ticketId: string, who: Headers): Promise<string[]> => (ticketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), who).expect(200)).body).customFields ?? []).map((v) => v.key);
  const valuesOf = async (ticketId: string, who: Headers) => ticketViewSchema.parse((await w.as(w.http.get(`/v1/tickets/${ticketId}`), who).expect(200)).body).customFields;
  const expected = (ids: { project: string; platform: string }) => [
    { fieldId: ids.project, key: 'project', type: 'TEXT', fill: 'MANUAL', value: SECRET_VALUE },
    { fieldId: ids.platform, key: 'platform', type: 'SELECT', fill: 'MANUAL', value: 'app', label: 'Aplicación' }, // the destination's label
  ];
  const noEventNamesAValue = async (): Promise<void> => expect(JSON.stringify(await w.connection.collection('outbox').find({}).toArray())).not.toContain(SECRET_VALUE);

  it('moves the ticket with the values B takes, under B\'s fields; the version, a NUMBER there, stays on the origin only', async () => {
    const ids = await catalogs();
    const fromTicketId = await openWithValues();
    const res = await w.as(w.http.post(`/v1/tickets/${fromTicketId}/product-move`), w.agent(w.ada)).send({ productId: w.productB, reason: SECRET_REASON }).expect(200);
    const { toTicketId } = res.body as { toTicketId: string };
    expect(await valuesOf(toTicketId, w.agent(w.bob))).toEqual(expected(ids));
    expect(await keysOf(fromTicketId, w.agent(w.ada))).toEqual(['project', 'platform', 'version']);
    await noEventNamesAValue();
  });

  it('moves a MULTI_SELECT to B only when B offers every option chosen, with B\'s labels (Q8, Q10)', async () => {
    const [adminA, adminB] = [await world.productAdminOf(w.productA), await world.productAdminOf(w.productB)];
    const modules = { key: 'modules', label: 'Módulos', type: 'MULTI_SELECT' };
    await addField(w.productA, adminA, { ...modules, options: [{ value: 'planos', label: 'Planos' }, { value: 'costos', label: 'Costos' }, { value: 'ventas', label: 'Ventas' }] });
    const modulesB = await addField(w.productB, adminB, { ...modules, options: [{ value: 'planos', label: 'Láminas' }, { value: 'costos', label: 'Presupuesto' }] });
    const open = async (chosen: string[]) => ((await w.as(w.http.post('/v1/tickets'), await w.customer()).send({ body: SECRET_BODY, customFields: { modules: chosen } }).expect(201)).body as { id: string }).id;
    const move = async (ticketId: string) => ((await w.as(w.http.post(`/v1/tickets/${ticketId}/product-move`), w.agent(w.ada)).send({ productId: w.productB, reason: SECRET_REASON }).expect(200)).body as { toTicketId: string }).toTicketId;

    expect(await valuesOf(await move(await open(['costos', 'planos'])), w.agent(w.bob))).toEqual([
      { fieldId: modulesB, key: 'modules', type: 'MULTI_SELECT', fill: 'MANUAL', value: ['costos', 'planos'], label: ['Presupuesto', 'Láminas'] },
    ]);
    expect(await keysOf(await move(await open(['planos', 'ventas'])), w.agent(w.bob))).toEqual([]); // B does not offer «Ventas»
  });

  it('splits a customer message into B with the same values a move carries, and leaves the original\'s as they were', async () => {
    const ids = await catalogs();
    const ticketId = await openWithValues();
    const second = ((await w.as(w.http.post(`/v1/tickets/${ticketId}/messages`), await w.customer()).send({ body: 'Also, the other app crashes' }).expect(201)).body as { id: string }).id;
    const res = await w.as(w.http.post(`/v1/tickets/${ticketId}/messages/${second}/split`), w.agent(w.ada)).send({ productId: w.productB, reason: SECRET_REASON }).expect(201);
    const { id } = res.body as { id: string };
    expect(await w.stored(id)).toMatchObject({ productId: toBinary(w.productB) });
    expect(await valuesOf(id, w.agent(w.bob))).toEqual(expected(ids));
    expect(await keysOf(ticketId, w.agent(w.ada))).toEqual(['project', 'platform', 'version']);
    await noEventNamesAValue();
  });
});
