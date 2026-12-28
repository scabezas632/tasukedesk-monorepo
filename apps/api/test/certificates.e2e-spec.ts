import {
  academyPathSchema, academySchema, completerListSchema, customerArticleSchema, customerCertificateSchema, customerExamSchema, issuedCertificateSchema, knowledgeProductListSchema, knowledgeSettingsSchema, learningPathCreatedSchema,
  offeredCertificateListSchema, productUsagesSchema, readerDataListSchema,
} from '@tasuke/contracts';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import { SetTenantAdmin } from '../src/identity/application/set-tenant-admin.js';
import { qrCodeOf } from '../src/knowledge/infrastructure/qr-code.js';
import { academyWorld } from './support/academy-world.js';
import { captureLogs } from './support/log-capture.js';
import { expectOk } from './support/result.js';
import { UNKNOWN, admin } from './support/ticketing-world.js';
import type { Headers } from './support/ticketing-world.js';

/** ADR-0170 §7, §9, §10 through the real app: customers open what they earned, and an editor annuls it. */
describe('the certificates of the academy (ADR-0170 §7)', () => {
  const [ACADEMY, DESK] = ['https://academia.example.com', 'https://desk.example.com'];
  const { w, people, settings, published, leavesNoTrace } = academyWorld({ customerPublicUrl: ACADEMY, apiPublicUrl: DESK });
  const logs = captureLogs();
  let { editor, boss } = people();
  const call = (academyName: string | null) => settings(boss, 'patch').send({ academyName }).expect(204);
  beforeEach(async () => {
    ({ editor, boss } = people());
    await call('Academia iBuilder');
  });

  const QUESTION = '00000000-0000-7000-8000-0000000000c1';
  const CERTIFICATES = '/v1/me/certificates';
  const get = (path: string, who: Headers) => w.as(w.http.get(path), who);
  const put = (path: string, who: Headers) => w.as(w.http.put(path), who);
  const examOf = async (id: string, certificate: boolean, expectedVersion = 0): Promise<void> => {
    const questions = [{ id: QUESTION, kind: 'TRUE_FALSE', text: 'El libro se cierra solo.', options: [], answer: false, reviewArticleId: null }];
    await put(`/v1/knowledge/exams/article/${id}`, editor).send({ enabled: true, passMark: 100, attemptsPerDay: 3, shuffled: false, certificate, questions, expectedVersion }).expect(200);
  };
  const examined = async (certificate = true): Promise<string> => {
    const id = await published();
    await examOf(id, certificate);
    return id;
  };
  const publishedPath = async (articleIds: readonly string[], certificate = true): Promise<string> => {
    const body = { productId: w.productA, title: 'Primeros pasos', description: 'Para empezar', articleIds, certificate };
    const { id } = learningPathCreatedSchema.parse((await w.as(w.http.post('/v1/knowledge/learning-paths'), editor).send(body).expect(201)).body);
    await w.as(w.http.post(`/v1/knowledge/learning-paths/${id}/publish`), editor).send({ expectedVersion: 1 }).expect(200);
    return id;
  };

  const ana = (name = 'Ana Ruiz') => w.customer({ sub: 'ana-1', name, email: 'ana@example.test' });
  const pass = async (who: Headers, examId: string) =>
    customerExamSchema.strict().parse((await w.as(w.http.post(`/v1/me/exams/${examId}/attempts`), who).send({ number: 1, attempt: 1, answers: [{ questionId: QUESTION, chosen: ['FALSE'] }] }).expect(200)).body);
  const complete = (who: Headers, articleId: string) => put(`/v1/me/articles/${articleId}/completion`, who).send({ number: 1 }).expect(200);
  const listed = async (who: Headers) => offeredCertificateListSchema.strict().parse((await get(CERTIFICATES, who).expect(200)).body).items;
  const counted = async (who: Headers) => academySchema.strict().parse((await get('/v1/me/academy', who).expect(200)).body).certificateCount;
  const opened = async (who: Headers, id: string) => customerCertificateSchema.strict().parse((await put(`${CERTIFICATES}/${id}`, who).expect(200)).body);
  const refused = async (who: Headers, id: string, status = 404) => w.problem(await put(`${CERTIFICATES}/${id}`, who).expect(status)).code;
  const correct = (who: Headers, id: string) => put(`${CERTIFICATES}/${id}/name`, who);
  const passersOf = async (id: string) => completerListSchema.strict().parse((await get(`/v1/knowledge/exams/article/${id}/passes`, editor).expect(200)).body).items;
  const annul = (certificateId: string, reason: string, who = editor) => w.as(w.http.post(`/v1/knowledge/certificates/${certificateId}/annulment`), who).send({ reason });
  /** «Certificados con enlace público», which is of the product, and «Es público», which is of each person. */
  const offer = (sharesCertificates: boolean) => settings(boss, 'patch').send({ sharesCertificates }).expect(204);
  const share = (who: Headers, id: string, shared = true) => put(`${CERTIFICATES}/${id}/public-link`, who).send({ shared });
  const turned = async (who: Headers, id: string, shared = true) => customerCertificateSchema.strict().parse((await share(who, id, shared).expect(200)).body).publicLink;
  /** What anybody gets of a link, by default where it says. */
  const visit = (link: string, host = new URL(link).host) => w.http.get(new URL(link).pathname).set('Host', host);
  /** A certificate of Ana's that is public, and its link. */
  const publicOne = async (): Promise<{ id: string; customer: Headers; link: string }> => {
    const [id, customer] = [await examined(), await ana()];
    await pass(customer, id);
    await opened(customer, id);
    await offer(true);
    return { id, customer, link: (await turned(customer, id))?.url ?? '' };
  };
  /** The kind of each event of a certificate, in order. */
  const recorded = async (): Promise<string[]> => {
    await w.dispatcher.drain();
    return (await w.connection.collection('audit_entries').find({ eventType: /^knowledge\.certificate/ }).sort({ occurredAt: 1, _id: 1 }).toArray()).map(({ eventType }) => String(eventType).replace('knowledge.certificate-', ''));
  };

  it('is titled in the language it was earned in, for good (ADR-0172 §5)', async () => {
    const [enter, customer] = [await published({ title: 'Entrar' }), await ana()];
    const pathId = await publishedPath([enter]);
    const translations = [{ language: 'en', title: 'First steps', description: 'To begin' }];
    await put(`/v1/knowledge/learning-paths/${pathId}`, editor).send({ title: 'Primeros pasos', description: 'Para empezar', articleIds: [enter], certificate: true, translations, expectedVersion: 2 }).expect(200);
    const translation = `/v1/knowledge/articles/${enter}/translations/en`;
    const { version } = (await put(`${translation}/draft`, editor).send({ title: 'Sign in', summary: 'The steps', text: 'Open it.', expectedVersion: 2 }).expect(200)).body as { version: number };
    await w.as(w.http.post(`${translation}/publish`), editor).send({ original: 1, expectedVersion: version }).expect(200);
    await put(`/v1/me/articles/${enter}/completion`, customer).send({ number: 2, language: 'en' }).expect(200);
    expect((await listed(customer)).map(({ title }) => title)).toEqual(['First steps']);
    expect((await opened(customer, pathId)).title).toBe('First steps');
    await put(`/v1/knowledge/learning-paths/${pathId}`, editor).send({ title: 'Primeros pasos', description: 'Para empezar', articleIds: [enter], certificate: true, translations: [], expectedVersion: 3 }).expect(200);
    expect((await opened(customer, pathId)).title).toBe('First steps');
  });

  it('is issued when who passed the exam opens it, with the logo of the product, and says the same from then on', async () => {
    const image = await sharp({ create: { width: 200, height: 50, channels: 4, background: '#0f766e' } }).png().toBuffer();
    await w.as(w.http.put(`/v1/products/${w.productA}/brand/logos/light`), boss).attach('file', image, 'logo.png').expect(200);
    const id = await examined();
    const customer = await ana();
    expect(customerArticleSchema.strict().parse((await get(`/v1/me/articles/${id}`, customer).expect(200)).body)).toMatchObject({ givesCertificate: true, exam: { passedAt: null } });
    expect([await listed(customer), await counted(customer), await refused(customer, id)]).toEqual([[], 0, 'CERTIFICATE_NOT_FOUND']);

    expect(await pass(customer, id)).toMatchObject({ hasCertificate: true });
    const offer = { id, kind: 'ARTICLE', title: 'Cambiar la clave', academyName: 'Academia iBuilder', examNumber: 1, earnedOn: expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/) as unknown, annulledAt: null };
    const logo = expect.stringMatching(/^https?:\/\/[^/]+\/v1\/widget\/logos\//) as unknown;
    const design = { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } };
    const brand = { logo, header: '#1e3a8a', headerInk: '#ffffff', accent: '#1e3a8a', ink: '#111827', soft: '#585d68' };
    const drawn = { name: 'Ana Ruiz', brand, design, signature: null, publicLink: null };
    expect([await listed(customer), await counted(customer), await w.count('certificates')]).toEqual([[{ ...offer, ...drawn }], 1, 0]);

    const certificate = await opened(customer, id.toUpperCase());
    expect(certificate).toEqual({ ...offer, ...drawn, currentName: 'Ana Ruiz', issuedAt: expect.any(String) as unknown, qr: null });
    await w.http.get(new URL(certificate.brand.logo ?? '').pathname).expect(200).expect('content-type', /^image\//);
    // The page of a portal of the academy loads nothing of another address (ADR-0176 §5).
    const atPortal = customerCertificateSchema.parse((await put(`${CERTIFICATES}/${id}`, customer).set('Host', new URL(ACADEMY).host).expect(200)).body);
    expect([certificate, atPortal].map(({ brand: { logo: url } }) => new URL(url ?? '').origin)).toEqual([DESK, ACADEMY]);

    await call('Otra academia');
    await examOf(id, false, 1);
    await w.as(w.http.post(`/v1/knowledge/articles/${id}/archive`), editor).send({ expectedVersion: 2 }).expect(200);
    expect(await opened(customer, id)).toEqual(certificate);
    expect([await listed(customer), await counted(customer), await recorded()]).toEqual([[{ ...offer, ...drawn }], 1, ['issued']]);
  });

  it('is given by a path without an exam to who completes it, and says of none that they passed it', async () => {
    const articleId = await published();
    const pathId = await publishedPath([articleId]);
    const customer = await ana();
    const path = async () => academyPathSchema.strict().parse((await get(`/v1/me/learning-paths/${pathId}`, customer).expect(200)).body);
    expect([await path(), await refused(customer, pathId)]).toMatchObject([{ givesCertificate: true, finishedAt: null }, 'CERTIFICATE_NOT_FOUND']);
    await complete(customer, articleId);
    expect(await path()).toMatchObject({ givesCertificate: true, finishedAt: expect.any(String) as unknown, certificateLook: { design: { frame: 'classic' }, brand: { accent: '#1e3a8a' } } });
    expect(await opened(customer, pathId)).toMatchObject({ id: pathId, kind: 'PATH', title: 'Primeros pasos', examNumber: null });
    expect(await refused(customer, articleId)).toBe('CERTIFICATE_NOT_FOUND'); // an article without an exam gives none
  });

  it('is offered while the option is on and the academy has a name, also to who earned it before', async () => {
    const id = await examined(false);
    const customer = await ana();
    expect(await pass(customer, id)).toMatchObject({ hasCertificate: false });
    expect([await listed(customer), await counted(customer), await refused(customer, id)]).toEqual([[], 0, 'CERTIFICATE_NOT_FOUND']);
    await examOf(id, true, 1);
    expect([(await listed(customer)).map((offer) => offer.id), await counted(customer)]).toEqual([[id], 1]);
    await call(null);
    expect([await listed(customer), await counted(customer), await refused(customer, id)]).toEqual([[], 0, 'CERTIFICATE_NOT_FOUND']);

    const products = async () => knowledgeProductListSchema.strict().parse((await get('/v1/knowledge/products', editor).expect(200)).body).items;
    expect((await products()).map(({ academyName }) => academyName)).toEqual([null]); // what tells the editor that it gives none
    await call('Academia iBuilder');
    expect((await products()).map(({ academyName }) => academyName)).toEqual(['Academia iBuilder']);
    expect((await opened(customer, id)).name).toBe('Ana Ruiz');
  });

  it('is issued again with the name that the product corrects, and only when asked', async () => {
    const id = await examined();
    await pass(await ana('Ana Riuz'), id);
    expect(w.problem(await correct(await ana('Ana Riuz'), id).expect(404)).code).toBe('CERTIFICATE_NOT_FOUND'); // it was never opened
    const first = await opened(await ana('Ana Riuz'), id);

    const customer = await ana('Ana Ruiz');
    expect(await opened(customer, id)).toEqual({ ...first, currentName: 'Ana Ruiz' });
    w.clock.advance({ minutes: 1 });
    const corrected = customerCertificateSchema.strict().parse((await correct(customer, id).expect(200)).body);
    expect(corrected).toEqual({ ...first, name: 'Ana Ruiz', currentName: 'Ana Ruiz', issuedAt: w.clock.now().toISOString() });
    w.clock.advance({ minutes: 1 });
    expect((await correct(customer, id).expect(200)).body).toEqual(corrected); // the same name changes nothing
    expect([await w.count('certificates'), await recorded()]).toEqual([1, ['issued', 'reissued']]);
  });

  it('is not issued with an e-mail address in the place of the name', async () => {
    const id = await examined();
    const nameless = await ana('ana@example.test');
    await pass(nameless, id);
    expect([await refused(nameless, id, 409), await w.count('certificates')]).toEqual(['CERTIFICATE_NAME_MISSING', 0]);
    await opened(await ana('Ana Ruiz'), id);
    const again = await ana('ana@example.test');
    expect(await opened(again, id)).toMatchObject({ name: 'Ana Ruiz', currentName: null });
    expect(w.problem(await correct(again, id).expect(409)).code).toBe('CERTIFICATE_NAME_MISSING');
  });

  it('is annulled for good by an editor, with a reason that only the team reads', async () => {
    const id = await examined();
    const [customer, beto] = [await ana(), await w.customer({ sub: 'beto-1', name: 'Beto Paz', email: 'beto@example.test' })];
    await pass(customer, id);
    await pass(beto, id);
    const { issuedAt } = await opened(customer, id);
    const passers = await passersOf(id);
    expect(passers).toMatchObject([{ name: 'Beto Paz', certificate: null }, { name: 'Ana Ruiz', certificate: { issuedAt, annulment: null } }]);
    const certificateId = passers[1]?.certificate?.id ?? '';

    for (const [reason, why] of [['  ', 'REQUIRED'], ['x'.repeat(301), 'TOO_LONG'], ['dos\nlíneas', 'INVALID']] as const) {
      expect(w.problem(await annul(certificateId, reason).expect(422))).toMatchObject({ code: 'INVALID_ANNULMENT', field: 'reason', reason: why });
    }
    for (const outsider of [w.agent(w.ada), w.agent(w.bob), w.agent(w.root)]) expect(w.problem(await annul(certificateId, 'No', outsider).expect(404)).code).toBe('CERTIFICATE_NOT_FOUND');
    for (const who of [customer, w.service(w.serviceKeyA)]) await annul(certificateId, 'No', who).expect(401);
    for (const unknown of [UNKNOWN, 'nada', id]) expect(w.problem(await annul(unknown, 'No').expect(404)).code).toBe('CERTIFICATE_NOT_FOUND');

    w.clock.advance({ minutes: 1 });
    const annulment = { at: w.clock.now().toISOString(), reason: 'Lo hizo otra persona' };
    expect(issuedCertificateSchema.strict().parse((await annul(certificateId, ' Lo hizo otra persona ').expect(200)).body)).toEqual({ id: certificateId, issuedAt, annulment });
    expect((await passersOf(id))[1]?.certificate).toEqual({ id: certificateId, issuedAt, annulment });
    expect(w.problem(await annul(certificateId, 'Otra vez').expect(409)).code).toBe('CERTIFICATE_ANNULLED');

    const own = await put(`${CERTIFICATES}/${id}`, customer).expect(200);
    expect(own.body).toMatchObject({ id, annulledAt: annulment.at });
    expect(JSON.stringify(own.body)).not.toContain('otra persona');
    expect(await listed(customer)).toMatchObject([{ id, annulledAt: annulment.at }]);
    expect(w.problem(await correct(await ana('Ana María Ruiz'), id).expect(409)).code).toBe('CERTIFICATE_ANNULLED');
    expect([await counted(customer), await recorded()]).toEqual([1, ['issued', 'annulled']]);
  });

  it('has a page anybody reads while the product and its person want it, always at the same link', async () => {
    const [id, customer] = [await examined(), await ana()];
    await pass(customer, id);
    expect(w.problem(await share(customer, id).expect(404)).code).toBe('CERTIFICATE_NOT_FOUND'); // it was never opened
    expect([(await opened(customer, id)).publicLink, w.problem(await share(customer, id).expect(409)).code]).toEqual([null, 'CERTIFICATE_LINK_NOT_OFFERED']);
    await offer(true);
    expect((await opened(customer, id)).publicLink).toEqual({ shared: false, url: null });
    const publicLink = await turned(customer, id);
    expect(publicLink).toEqual({ shared: true, url: expect.stringMatching(/^https:\/\/academia\.example\.com\/v1\/public\/certificates\/[\w-]{43}$/) as unknown });
    const link = publicLink?.url ?? '';

    const page = await visit(link).set('Accept-Language', 'es').expect(200);
    for (const said of ['Ana Ruiz', 'aprobó', 'Cambiar la clave', 'Academia iBuilder', 'Es auténtico']) expect(page.text).toContain(said);
    for (const kept of ['ana@example.test', 'ana-1', id, w.productA]) expect(page.text).not.toContain(kept);
    expect(page.headers).toMatchObject({ 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' });

    // The academy draws the same: the code of the address of the page is in the page and in what it is opened with.
    const own = await opened(customer, id);
    expect(own.qr).toEqual(qrCodeOf(link));
    expect(page.text).toContain(`<a class="qr" href="${link}">`);
    expect(page.text).toContain(`<path d="${own.qr?.path ?? ''}"`);
    expect((await listed(customer)).map((one) => [one.name, one.publicLink])).toEqual([['Ana Ruiz', publicLink]]);

    await offer(false);
    await visit(link).expect(404);
    expect(await opened(customer, id)).toMatchObject({ publicLink: { shared: true, url: null }, qr: null });
    await offer(true);
    await visit(link).expect(200);
    expect(await turned(customer, id, false)).toEqual({ shared: false, url: null });
    expect((await visit(link).expect(404)).text).not.toContain('Ana Ruiz');
    expect([await turned(customer, id), await turned(customer, id)]).toEqual([publicLink, publicLink]);
    expect(await recorded()).toEqual(['issued', 'shared', 'unshared', 'shared']);
  });

  it('takes the new design of its product and keeps the signature it was issued with (ADR-0170 §7)', async () => {
    const design = (title: string, frame: 'classic' | 'plain' | 'none', name: string) => ({ header: 'name', frame, medal: false, title: { es: title, en: '' }, signature: { name, role: 'Dirección' } });
    await settings(boss, 'patch').send({ certificate: design('Constancia', 'plain', 'Elena Prado') }).expect(204);
    expect(knowledgeSettingsSchema.strict().parse((await settings(boss, 'get').expect(200)).body)).toMatchObject({
      certificate: { ...design('Constancia', 'plain', 'Elena Prado'), title: { es: 'Constancia', en: 'Certificate' } },
      certificateBrand: { logo: null, accent: '#1e3a8a' },
    });
    const { link, id, customer } = await publicOne();
    expect(await opened(customer, id)).toMatchObject({ design: { frame: 'plain' }, signature: { name: 'Elena Prado', role: 'Dirección' } });

    await settings(boss, 'patch').send({ certificate: design('Diploma', 'none', 'Otra Persona') }).expect(204);
    const page = (await visit(link).set('Accept-Language', 'es').expect(200)).text;
    expect(page).toContain('<h2 class="heading">Diploma</h2>');
    expect(page).toContain('<div class="frame strip" aria-hidden="true"></div>');
    expect(page).toContain('<dd>Elena Prado</dd>');
    expect(page).not.toContain('Otra Persona');
    expect((await listed(customer))[0]).toMatchObject({ design: { frame: 'none', title: { es: 'Diploma' } }, signature: { name: 'Elena Prado' } });
    await w.dispatcher.drain();
    const audited = await w.connection.collection('audit_entries').find({ eventType: 'knowledge.settings-changed' }).toArray();
    expect(JSON.stringify(audited)).not.toMatch(/Elena|Otra Persona|Diploma|Constancia/);
  });

  it('says in its page that it was annulled, and no longer whose it was', async () => {
    const { id, customer, link } = await publicOne();
    await annul((await passersOf(id))[0]?.certificate?.id ?? '', 'Lo hizo otra persona').expect(200);
    const page = await visit(link).set('Accept-Language', 'es').expect(200);
    expect(page.text).toContain('Este certificado fue anulado');
    expect(page.text).not.toContain('class="qr"');
    expect(page.text).not.toMatch(/Ana Ruiz|otra persona|auténtico/);
    expect(await opened(customer, id)).toMatchObject({ publicLink: { shared: true, url: link }, qr: null }); // its page has no code either
    expect([await turned(customer, id, false), w.problem(await share(customer, id).expect(409)).code]).toEqual([null, 'CERTIFICATE_ANNULLED']);
    await visit(link).expect(404);
  });

  it('is offered with a public link by who administers the product, who reads where the links are', async () => {
    const read = async () => knowledgeSettingsSchema.strict().parse((await settings(boss).expect(200)).body);
    expect(await read()).toMatchObject({ sharesCertificates: false, certificateAddress: { url: ACADEMY, forCustomers: true } });
    await settings(editor, 'patch').send({ sharesCertificates: true }).expect(403);
    await offer(true);
    expect(await read()).toMatchObject({ sharesCertificates: true, academyName: 'Academia iBuilder' });
    await w.dispatcher.drain();
    const audited = await w.connection.collection('audit_entries').find({ eventType: 'knowledge.settings-changed', 'facts.keys': 'sharesCertificates' }).toArray();
    expect(audited.map(({ facts }) => facts as unknown)).toEqual([{ productId: w.productA, keys: ['sharesCertificates'], suggestsArticles: false, sharesCertificates: true, showsCompanyProgress: false }]);
  });

  it('answers at the address for the customers with its logo, where nothing else does, and that of the installation leads there', async () => {
    const image = await sharp({ create: { width: 200, height: 50, channels: 4, background: '#0f766e' } }).png().toBuffer();
    await w.as(w.http.put(`/v1/products/${w.productA}/brand/logos/light`), boss).attach('file', image, 'logo.png').expect(200);
    const { customer, link } = await publicOne();
    const logo = /<img src="([^"]+)"/.exec((await visit(link).expect(200)).text)?.[1] ?? '';
    expect(logo).toMatch(/^https:\/\/academia\.example\.com\/v1\/widget\/logos\//);
    await visit(logo).expect(200).expect('content-type', /^image\//);

    const [academy, desk] = [new URL(ACADEMY).host, new URL(DESK).host];
    for (const path of ['/', '/v1/health', '/v1/knowledge/products', '/v1/me/tickets', '/v1/public/field-requests/x']) await w.as(w.http.get(path).set('Host', academy), customer).expect(404).expect('content-type', /^text\/html/);
    await w.http.get(CERTIFICATES).set('Host', academy).expect(401); // the academy of a portal asks for it there (ADR-0176 §2), and only of who says who they are
    await w.http.get('/v1/health').set('Host', desk).expect(200);
    await visit(link, desk).expect(301).expect('location', link);
  });

  it('is of who earned it, and of nobody else', async () => {
    const id = await examined();
    const group = await w.group();
    await w.groupAlias(group, w.productA, 'Mi cuenta');
    const member = await w.groupCustomer(group, { sub: 'gina-1', name: 'Gina Grupo', email: 'gina@example.test' });
    await pass(member, id);
    expect(await opened(member, id)).toMatchObject({ name: 'Gina Grupo', academyName: 'Academia iBuilder' });
    for (const other of [await ana(), await w.customer({}, w.productB, 'B')]) {
      expect([await listed(other), await refused(other, id), w.problem(await correct(other, id).expect(404)).code]).toEqual([[], 'CERTIFICATE_NOT_FOUND', 'CERTIFICATE_NOT_FOUND']);
      for (const shared of [true, false]) expect(w.problem(await share(other, id, shared).expect(404)).code).toBe('CERTIFICATE_NOT_FOUND');
    }
    for (const unknown of [UNKNOWN, 'nada']) expect(await refused(member, unknown)).toBe('CERTIFICATE_NOT_FOUND');
    for (const who of [w.agent(w.ada), editor, w.service(w.serviceKeyA)]) {
      await get(CERTIFICATES, who).expect(401);
      await put(`${CERTIFICATES}/${id}`, who).expect(401);
      await correct(who, id).expect(401);
      await share(who, id).expect(401);
    }
  });

  it('is one, however many tabs open it at once', async () => {
    const id = await examined();
    const customer = await ana();
    await pass(customer, id);
    const answers = await Promise.all(Array.from({ length: 5 }, () => put(`${CERTIFICATES}/${id}`, customer)));
    expect(answers.map(({ status }) => status)).toEqual(Array(5).fill(200));
    expect(new Set(answers.map(({ body }) => JSON.stringify(body))).size).toBe(1);
    expect([await w.count('certificates'), await recorded()]).toEqual([1, ['issued']]);
  });

  it('says the name, the reason and the link in no log, event or audit entry', async () => {
    const id = await examined();
    const customer = await ana('Ana Palabrasecreta');
    await pass(customer, id);
    await opened(customer, id);
    await offer(true);
    logs.start();
    logs.expectLive();
    const code = new URL((await turned(customer, id))?.url ?? '').pathname.split('/').at(-1) ?? '';
    for (const host of [ACADEMY, DESK]) await visit(`${host}/v1/public/certificates/${code}`);
    expect(code).toHaveLength(43);
    for (const line of logs.lines) for (const secret of ['Palabrasecreta', code]) expect(line).not.toContain(secret);
    const certificateId = (await passersOf(id))[0]?.certificate?.id ?? '';
    await annul(certificateId, 'Motivo Palabrasecreta').expect(200);
    await w.dispatcher.drain();
    const contactId = (await passersOf(id))[0]?.contactId;
    const audited = await w.connection.collection('audit_entries').find({ eventType: /^knowledge\.certificate/ }).toArray();
    expect(audited.map(({ facts }) => facts as unknown)).toEqual(Array(3).fill({ certificateId, productId: w.productA, contactId, articleId: id }));
    const kept = JSON.stringify([audited, await w.connection.collection('outbox').find({ type: /certificate/ }).toArray()]);
    for (const secret of ['Palabrasecreta', 'example.test', code]) expect(kept).not.toContain(secret);
    await leavesNoTrace('Motivoquenoestá', async () => {
      await annul(certificateId, 'Motivoquenoestá').expect(409);
      await get('/v1/me/articles/' + id, customer).expect(200);
    });
  });

  it('goes with the person who asks to be erased, and with its product, which says how many it gave', async () => {
    const { id, customer, link } = await publicOne();
    const beto = await w.customer({ sub: 'beto-1', name: 'Beto Paz', email: 'beto@example.test' });
    await pass(beto, id);
    await opened(beto, id);
    const other = (await turned(beto, id))?.url ?? '';
    await visit(link).expect(200);
    const contactId = (await passersOf(id)).find(({ name }) => name === 'Ana Ruiz')?.contactId ?? '';
    const kept = async () => readerDataListSchema.strict().parse((await get(`/v1/knowledge/readers/${contactId}`, boss).expect(200)).body).items;
    expect(await kept()).toEqual([{ productId: w.productA, readings: 0, completed: 1, passed: 1, attempts: 1, certificates: 1 }]);
    await w.as(w.http.delete(`/v1/knowledge/products/${w.productA}/readers/${contactId}`), boss).expect(204);
    expect([await kept(), await listed(customer), await refused(customer, id), await w.count('certificates')]).toEqual([[], [], 'CERTIFICATE_NOT_FOUND', 1]);
    await visit(link).expect(404);
    await visit(other).expect(200);

    expectOk(await w.app.get(SetTenantAdmin).execute({ actor: admin, agentId: w.root, tenantAdmin: true })); // who may delete a product (ADR-0115)
    const root = w.agent(w.root);
    await w.as(w.http.post(`/v1/products/${w.productA}/deactivate`), root).expect(204);
    await visit(other).expect(404); // Beto cannot come in to make it private
    await w.as(w.http.post(`/v1/products/${w.productA}/reactivate`), root).expect(204);
    await visit(other).expect(200);
    await w.as(w.http.post(`/v1/products/${w.productA}/deactivate`), root).expect(204);
    expect(productUsagesSchema.parse((await get(`/v1/products/${w.productA}/usages`, root).expect(200)).body).toDelete).toMatchObject({ articles: 1, certificates: 1 });
    await w.as(w.http.delete(`/v1/products/${w.productA}`), root).expect(204);
    expect(await w.count('certificates')).toBe(0);
    await visit(other).expect(404);
  });
});
