import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { FakeKnowledgeCustomers } from '../../../../test/fakes/fake-knowledge-customers.js';
import { InMemoryArticleRepository } from '../../../../test/fakes/in-memory-article.repository.js';
import { InMemoryCertificateRepository } from '../../../../test/fakes/in-memory-certificate.repository.js';
import { InMemoryExamRepository } from '../../../../test/fakes/in-memory-exam.repository.js';
import { InMemoryKnowledgeSettingsRepository } from '../../../../test/fakes/in-memory-knowledge-settings.repository.js';
import { InMemoryLearningPathRepository } from '../../../../test/fakes/in-memory-learning-path.repository.js';
import { InMemoryCourseRepository } from '../../../../test/fakes/in-memory-course.repository.js';
import { InMemoryLearningProgressStore } from '../../../../test/fakes/in-memory-learning-progress.store.js';
import { InMemoryUnitOfWork } from '../../../../test/in-memory/in-memory-unit-of-work.js';
import { lengthsOf } from '../../../../test/support/article-lengths.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { ConcurrencyError } from '../../../shared/kernel/domain-error.js';
import { DEFAULT_PUBLIC_PAGE_APPEARANCE } from '../../../shared/kernel/public-page-appearance.js';
import { Article } from '../../domain/article.js';
import { certificateBrandOf } from '../../domain/certificate-brand.js';
import { CertificateAnnulledError, CertificateLinkNotOfferedError, CertificateNameMissingError, CertificateNotFoundError, InvalidAnnulmentError } from '../../domain/certificate.errors.js';
import { Certificate, CERTIFICATE_ANNULLED, CERTIFICATE_ISSUED, CERTIFICATE_REISSUED, CERTIFICATE_SHARED, CERTIFICATE_UNSHARED } from '../../domain/certificate.js';
import { Exam } from '../../domain/exam.js';
import type { KnowledgeSettingsChanges } from '../../domain/knowledge-settings.js';
import { Course } from '../../domain/course.js';
import { LearningPath } from '../../domain/learning-path.js';
import { AnnulCertificate } from '../certificate-annulment.js';
import { GetAcademy } from '../customer-academy.js';
import { CorrectCertificateName, ListCustomerCertificates, OpenCertificate, ShareCertificate } from '../customer-certificates.js';
import type { CustomerCertificate, CustomerCertificatesDeps } from '../customer-certificates.js';
import { KnowledgeAccessPolicy } from '../knowledge-access.policy.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [HELP, BILLING, FOREIGN, GROUP, EDITH, ANA, BETO] = [id('aa'), id('ab'), id('ac'), id('b1'), id('e0'), id('e1'), id('e2')];

const customer = (contactId = ANA, productId = HELP): ActorRef => ({ type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId, productId, companyScope: false });
const ofGroup: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, groupId: GROUP, companyScope: false };
const dojo = (role: 'AUTHOR' | 'EDITOR', productId = HELP): ActorRef => ({ type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId, role }], teamIds: [] });
const admin: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [{ productId: HELP, role: 'PRODUCT_ADMIN' }], teamIds: [] };

const DESIGN = { header: 'band', frame: 'classic', medal: true, title: { es: 'Certificado', en: 'Certificate' } };
const lookOf = (productId: string) => ({ ...DEFAULT_PUBLIC_PAGE_APPEARANCE, logo: { light: `https://api.example/${productId}.png`, dark: null } });
const brandOf = (productId: string) => certificateBrandOf(lookOf(productId));

/** ADR-0170 §7: the certificates as the person they are of has them, and as an editor annuls one. */
describe('the certificates of a customer', () => {
  let articles: InMemoryArticleRepository;
  let courses: InMemoryCourseRepository;
  let learningPaths: InMemoryLearningPathRepository;
  let exams: InMemoryExamRepository;
  let progress: InMemoryLearningProgressStore;
  let settings: InMemoryKnowledgeSettingsRepository;
  let certificates: InMemoryCertificateRepository;
  let clock: FakeClock;
  let deps: CustomerCertificatesDeps;
  let list: ListCustomerCertificates;
  let open: OpenCertificate;
  let correct: CorrectCertificateName;
  let share: ShareCertificate;
  let annul: AnnulCertificate;
  /** What the products call each person now. */
  let names: Map<string, string>;
  /** Where each product is. */
  let zones: Map<string, string>;
  let ids: FakeIdGenerator;
  const contexts = () => new DefaultDomainContextFactory(clock, ids);
  const ctx = (actor: ActorRef = admin) => contexts().create({ actor });

  beforeEach(async () => {
    ids = new FakeIdGenerator();
    [articles, courses, exams, progress] = [new InMemoryArticleRepository(), new InMemoryCourseRepository(), new InMemoryExamRepository(), new InMemoryLearningProgressStore()];
    [settings, certificates, clock] = [new InMemoryKnowledgeSettingsRepository(), new InMemoryCertificateRepository(), new FakeClock(new Date('2027-01-03T02:00:00.000Z'))];
    names = new Map([[ANA, 'Ana Pérez'], [BETO, 'Beto Sosa']]);
    zones = new Map([[HELP, 'America/Santiago']]);
    let drawn = 0;
    learningPaths = new InMemoryLearningPathRepository();
    deps = {
      learningPaths, articles, courses, exams, progress, settings, certificates,
      customers: new FakeKnowledgeCustomers({ productIds: [HELP, BILLING], aliases: [] }),
      people: { namesOf: (contactIds) => Promise.resolve(new Map(contactIds.flatMap((contactId) => (names.has(contactId) ? [[contactId, { name: names.get(contactId) ?? '', company: null }] as const] : [])))) },
      appearances: { appearanceOf: (productId) => Promise.resolve(lookOf(productId)) },
      calendar: { timeZoneOf: (productId) => Promise.resolve(zones.get(productId) ?? 'UTC') },
      links: { codeFor: () => `code-${String(++drawn)}`, urlOf: (code) => `https://academia.example/${code}` },
      unitOfWork: new InMemoryUnitOfWork(),
      contexts: contexts(),
    };
    [list, open, correct, share] = [new ListCustomerCertificates(deps), new OpenCertificate(deps), new CorrectCertificateName(deps), new ShareCertificate(deps)];
    annul = new AnnulCertificate({ certificates, policy: new KnowledgeAccessPolicy(), contexts: contexts() });
    await call('Academia Libro de Obra');
  });

  /** What the product calls its academy. */
  const call = (academyName: string | null, productId = HELP): Promise<void> => decide({ academyName }, productId);
  const decide = async (changes: KnowledgeSettingsChanges, productId = HELP): Promise<void> => {
    const current = await settings.of(productId);
    expectOk(current.change(changes, ctx()));
    if (current.peekEvents().length > 0) expectOk(await settings.save(current));
  };
  const article = async (title = 'Entrar a la obra', productId = HELP): Promise<string> => {
    const written = expectOk(Article.create({ productId, content: { title, summary: 's', text: 't', topicIds: [], language: 'es' } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await articles.save(written));
    return written.id;
  };
  const changeArticle = async (articleId: string, change: (article: Article) => void): Promise<void> => {
    const found = (await articles.findById(articleId)).unwrap();
    change(found);
    expectOk(await articles.save(found));
  };
  /** The article asks for an exam that gives a certificate, or not. */
  const examOf = async (articleId: string, { certificate = true, enabled = true, productId = HELP } = {}): Promise<void> => {
    const found = await exams.findById(articleId);
    const exam = found.isSome() ? found.unwrap() : Exam.initial({ kind: 'ARTICLE', id: articleId, productId });
    const question = { id: id('f1'), kind: 'TRUE_FALSE' as const, text: '¿Se cierra solo?', options: [], answer: false, reviewArticleId: null };
    expectOk(exam.change({ enabled, passMark: 80, attemptsPerDay: 3, shuffled: false, certificate, questions: [question] }, ctx()));
    expectOk(await exams.save(exam));
  };
  const course = async (articleIds: readonly string[], { certificate = true, title = 'Primeros pasos' } = {}): Promise<string> => {
    const written = expectOk(Course.create({ productId: HELP, content: { title, description: 'd', articleIds, certificate } }, ctx()));
    expectOk(written.publish(ctx()));
    expectOk(await courses.save(written));
    return written.id;
  };
  const who = (contactId = ANA, productId = HELP) => ({ id: ids.next(), contactId, productId, at: clock.now() });
  const passed = (examId: string, contactId = ANA, productId = HELP): Promise<void> => progress.pass({ ...who(contactId, productId), examId, number: 2 });
  const completed = (articleId: string): Promise<void> => progress.complete({ ...who(), articleId, number: 1 });
  /** An article whose exam gives a certificate, which the person passed. */
  const earned = async (title?: string, contactId = ANA): Promise<string> => {
    const articleId = await article(title);
    await examOf(articleId);
    await passed(articleId, contactId);
    return articleId;
  };
  const listed = async (actor: ActorRef = customer()): Promise<readonly string[]> => (await list.execute({ actor })).map(({ title }) => title);
  const opened = async (subjectId: string, actor: ActorRef = customer()) => expectOk(await open.execute({ actor, certificateId: subjectId }));
  const issuedOf = async (subjectId: string): Promise<Certificate> => (await certificates.findOf(ANA, subjectId)).unwrap();
  const events = (): readonly string[] => certificates.outbox.map(({ type }) => type);

  describe('are listed', () => {
    it('from the moment they are earned, the last one first, on the day it was where the product is', async () => {
      const entered = await earned();
      clock.advance({ minutes: 180 });
      const keys = await article('Claves');
      await completed(keys);
      const walked = await course([keys]);
      const drawn = { name: 'Ana Pérez', brand: brandOf(HELP), design: DESIGN, signature: null, publicLink: null };
      expect(await list.execute({ actor: customer() })).toEqual([
        { id: walked, kind: 'COURSE', title: 'Primeros pasos', academyName: 'Academia Libro de Obra', examNumber: null, earnedOn: '2027-01-03', annulledAt: null, ...drawn },
        { id: entered, kind: 'ARTICLE', title: 'Entrar a la obra', academyName: 'Academia Libro de Obra', examNumber: 2, earnedOn: '2027-01-02', annulledAt: null, ...drawn },
      ]);
      expect(events()).toEqual([]); // reading the list issues none
    });

    it('and stay as they were issued, whatever becomes of the article, its exam and the name of the academy', async () => {
      const [kept, left] = [await earned('Entrar'), await earned('Salir')];
      await opened(kept);
      await call('Otra academia');
      for (const articleId of [kept, left]) await changeArticle(articleId, (found) => expectOk(found.archive(ctx())));
      expect((await list.execute({ actor: customer() })).map(({ title, academyName }) => [title, academyName])).toEqual([['Entrar', 'Academia Libro de Obra']]);
      expect(await opened(kept)).toMatchObject({ title: 'Entrar', academyName: 'Academia Libro de Obra' });
      expectErr(await open.execute({ actor: customer(), certificateId: left }), CertificateNotFoundError);
    });

    it.each<[string, (articleId: string) => Promise<void>]>([
      ['the academy has no name', () => call(null)],
      ['the exam gives none', (articleId) => examOf(articleId, { certificate: false })],
      ['the exam is off', (articleId) => examOf(articleId, { enabled: false })],
    ])('not while %s, and again when it does', async (_, change) => {
      const articleId = await earned();
      await change(articleId);
      expect(await listed()).toEqual([]);
      expectErr(await open.execute({ actor: customer(), certificateId: articleId }), CertificateNotFoundError);
      await call('Academia Libro de Obra');
      await examOf(articleId);
      expect(await listed()).toEqual(['Entrar a la obra']);
    });

    it('of every product a group reads, each with the name of its academy, and only their own', async () => {
      await earned('Entrar');
      await earned('De otra persona', BETO);
      for (const [productId, name, title] of [[BILLING, 'Escuela de facturas', 'Emitir'], [FOREIGN, 'Ajena', 'Ajeno']] as const) {
        await call(name, productId);
        const articleId = await article(title, productId);
        await examOf(articleId, { productId });
        await passed(articleId, ANA, productId);
      }
      expect((await list.execute({ actor: ofGroup })).map(({ title, academyName }) => [title, academyName])).toEqual([['Emitir', 'Escuela de facturas'], ['Entrar', 'Academia Libro de Obra']]);
      expect([await listed(), await listed(customer(BETO)), await listed(customer(ANA, FOREIGN))]).toEqual([['Entrar'], ['De otra persona'], ['Ajeno']]);
      expect(await listed(admin)).toEqual([]);
    });
  });

  describe('carry the design of their product and their signature (ADR-0170 §7)', () => {
    const certificate = { header: 'name', frame: 'plain', medal: false, title: { es: 'Diploma', en: '' }, signature: { name: 'Elena Prado', role: 'Dirección' } } as const;
    const design = { header: 'name', frame: 'plain', medal: false, title: { es: 'Diploma', en: 'Certificate' } };
    const drawnAs = async () => (await list.execute({ actor: customer() })).map((one) => [one.title, one.design, one.signature]);

    it('before it is issued the signature it would take; once issued its own, and none once annulled; the design always the one of now', async () => {
      await decide({ certificate });
      const [kept] = [await earned('Entrar'), await earned('Salir')];
      const issued = await opened(kept);
      expect(issued).toMatchObject({ design, signature: certificate.signature });
      await decide({ certificate: { ...certificate, header: 'logo', signature: { name: 'Otra persona', role: '' } } });
      expect(await drawnAs()).toEqual([
        ['Entrar', { ...design, header: 'logo' }, certificate.signature],
        ['Salir', { ...design, header: 'logo' }, { name: 'Otra persona', role: '' }],
      ]);
      expect((await opened(kept)).signature).toEqual(certificate.signature);
      names.set(ANA, 'Ana María Pérez');
      expect(expectOk(await correct.execute({ actor: customer(), certificateId: kept })).signature).toEqual(certificate.signature);
      expectOk(await annul.execute({ actor: admin, certificateId: (await issuedOf(kept)).id, reason: 'Error.' }));
      expect((await drawnAs())[0]).toEqual(['Entrar', { ...design, header: 'logo' }, null]);
      expect((await opened(kept)).signature).toBeNull();
    });

    it('reads the settings once for each product, however many there are', async () => {
      await earned('Uno');
      await earned('Dos');
      const read = vi.spyOn(settings, 'of');
      await list.execute({ actor: customer() });
      expect(read).toHaveBeenCalledTimes(1);
    });
  });

  describe('are listed with what the academy draws them with', () => {
    const shown = async () => (await list.execute({ actor: customer() })).map(({ title, name, publicLink }) => ({ title, name, publicLink }));

    it('the name each was issued with; before that, what the product calls them now, or none', async () => {
      const [kept] = [await earned('Entrar'), await earned('Salir')];
      await opened(kept);
      names.set(ANA, 'Ana María Pérez');
      expect((await shown()).map(({ title, name }) => [title, name])).toEqual([['Entrar', 'Ana Pérez'], ['Salir', 'Ana María Pérez']]);
      for (const unusable of ['ana@constructora.example', undefined]) {
        if (unusable === undefined) names.delete(ANA);
        else names.set(ANA, unusable);
        expect((await shown()).map(({ name }) => name)).toEqual(['Ana Pérez', null]);
      }
    });

    it('how their person left each one public; one never opened is not shared', async () => {
      const [one] = [await earned('Entrar'), await earned('Salir')];
      await opened(one);
      expect((await shown()).map(({ publicLink }) => publicLink)).toEqual([null, null]);
      await decide({ sharesCertificates: true });
      expectOk(await share.execute({ actor: customer(), certificateId: one, shared: true }));
      expect((await shown()).map(({ publicLink }) => publicLink)).toEqual([{ shared: true, url: 'https://academia.example/code-1' }, { shared: false, url: null }]);
      await decide({ sharesCertificates: false });
      expect((await shown()).map(({ publicLink }) => publicLink)).toEqual([{ shared: true, url: null }, null]);
    });

    it('its name also once it is annulled', async () => {
      const articleId = await earned();
      await opened(articleId);
      expectOk(await annul.execute({ actor: admin, certificateId: (await issuedOf(articleId)).id, reason: 'Error.' }));
      names.delete(ANA);
      expect((await shown()).map(({ name }) => name)).toEqual(['Ana Pérez']);
    });

    it('asking each product once, however many it has', async () => {
      for (const title of ['Entrar', 'Salir', 'Claves']) await earned(title);
      await opened((await list.execute({ actor: customer() }))[0]?.id ?? '');
      const appearanceOf = vi.spyOn(deps.appearances, 'appearanceOf');
      const settingsOf = vi.spyOn(settings, 'of');
      const namesOf = vi.spyOn(deps.people, 'namesOf');
      expect(await list.execute({ actor: customer() })).toHaveLength(3);
      expect([appearanceOf.mock.calls, settingsOf.mock.calls, namesOf.mock.calls]).toEqual([[[HELP]], [[HELP]], [[[ANA]]]]);
    });
  });

  it('are counted in the academy, which leads to them, as many as the list has', async () => {
    const academy = new GetAcademy({ ...deps, lengths: lengthsOf(articles), settings, topics: { topicsOf: () => Promise.resolve([]) } });
    const seen = async (actor: ActorRef = customer()) => [(await academy.execute({ actor })).certificateCount, (await listed(actor)).length];
    expect(await seen()).toEqual([0, 0]);
    const [kept, left] = [await earned('Entrar'), await earned('Salir')];
    await opened(kept);
    expect([await seen(), await seen(ofGroup), await seen(customer(BETO))]).toEqual([[2, 2], [2, 2], [0, 0]]);
    for (const articleId of [kept, left]) await examOf(articleId, { certificate: false });
    expect(await seen()).toEqual([1, 1]);
    expectOk(await annul.execute({ actor: admin, certificateId: (await issuedOf(kept)).id, reason: 'Error.' }));
    expect(await seen()).toEqual([1, 1]); // that it was annulled is told there too
  });

  describe('of a path of courses (ADR-0177 §3)', () => {
    const path = async (courseIds: readonly string[], { certificate = true, title = 'Ruta de obra' } = {}): Promise<string> => {
      const written = expectOk(LearningPath.create({ productId: HELP, content: { title, description: 'd', courseIds, certificate } }, ctx()));
      expectOk(written.publish(ctx()));
      expectOk(await learningPaths.save(written));
      return written.id;
    };
    const changePath = async (learningPathId: string, action: (path: LearningPath) => void): Promise<void> => {
      const found = (await learningPaths.findById(learningPathId)).unwrap();
      action(found);
      expectOk(await learningPaths.save(found));
    };
    const words = (title: string, courseIds: readonly string[], certificate: boolean) => ({ title, description: 'd', courseIds, certificate });
    /** Two courses without a certificate of their own, finished on two days, and the path of both. */
    const walked = async ({ certificate = true } = {}): Promise<{ learningPathId: string; courseIds: readonly string[] }> => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const courseIds = [await course([enter], { certificate: false }), await course([keys], { certificate: false, title: 'Claves' })];
      const learningPathId = await path(courseIds, { certificate });
      for (const [index, articleId] of [enter, keys].entries()) {
        await completed(articleId);
        await progress.finish({ ...who(), courseId: courseIds[index] ?? '', articleIds: [articleId] });
        clock.advance({ minutes: 24 * 60 });
      }
      return { learningPathId, courseIds };
    };

    it('is given for finishing it, also to whoever did before it gave one: they completed it, on the day of its last course, with no exam', async () => {
      const { learningPathId, courseIds } = await walked({ certificate: false });
      expect(await listed()).toEqual([]);
      expectErr(await open.execute({ actor: customer(), certificateId: learningPathId }), CertificateNotFoundError);
      await changePath(learningPathId, (found) => expectOk(found.change(words('Ruta de obra', courseIds, true), ctx())));
      expect(await opened(learningPathId)).toMatchObject({ id: learningPathId, kind: 'PATH', title: 'Ruta de obra', examNumber: null, earnedOn: '2027-01-03', name: 'Ana Pérez', annulledAt: null });
      expect([await listed(), events()]).toEqual([['Ruta de obra'], [CERTIFICATE_ISSUED]]);
      expect(await listed(customer(BETO))).toEqual([]);
    });

    it('is not given half way, with one of its courses still to finish', async () => {
      const [enter, keys] = [await article('Entrar'), await article('Claves')];
      const learningPathId = await path([await course([enter], { certificate: false }), await course([keys], { certificate: false, title: 'Claves' })]);
      await completed(enter);
      expect(await listed()).toEqual([]);
      expectErr(await open.execute({ actor: customer(), certificateId: learningPathId }), CertificateNotFoundError);
      await completed(keys);
      expect(await listed()).toEqual(['Ruta de obra']);
    });

    it('stays as it was issued when the path is renamed, gives none any more or is archived, and can be annulled', async () => {
      const { learningPathId, courseIds } = await walked();
      const issued = await opened(learningPathId);
      await changePath(learningPathId, (found) => expectOk(found.change(words('Otro nombre', courseIds, false), ctx())));
      expect(await opened(learningPathId)).toEqual(issued);
      await changePath(learningPathId, (found) => expectOk(found.archive(ctx())));
      expect(await listed()).toEqual(['Ruta de obra']);
      expectOk(await annul.execute({ actor: admin, certificateId: (await issuedOf(learningPathId)).id, reason: 'Error.' }));
      expect((await opened(learningPathId)).annulledAt).toEqual(clock.now());
    });

    it('is counted in the academy, apart from those of its courses', async () => {
      const enter = await article('Entrar');
      await path([await course([enter])]);
      await completed(enter);
      const academy = new GetAcademy({ ...deps, lengths: lengthsOf(articles), settings, topics: { topicsOf: () => Promise.resolve([]) } });
      expect([(await academy.execute({ actor: customer() })).certificateCount, (await list.execute({ actor: customer() })).map(({ kind }) => kind).sort()]).toEqual([2, ['COURSE', 'PATH']]);
    });
  });

  describe('are opened', () => {
    it('which issues them once, with the name the product sends, and never says their address nor how many they had right', async () => {
      const articleId = await earned();
      clock.advance({ minutes: 5 });
      const at = clock.now();
      const certificate = await opened(articleId.toUpperCase());
      expect(certificate).toEqual({
        id: articleId, kind: 'ARTICLE', title: 'Entrar a la obra', academyName: 'Academia Libro de Obra', examNumber: 2, earnedOn: '2027-01-02', annulledAt: null,
        name: 'Ana Pérez', currentName: 'Ana Pérez', brand: brandOf(HELP), design: DESIGN, signature: null, issuedAt: at, publicLink: null,
      });
      clock.advance({ minutes: 5 });
      expect(await opened(articleId)).toEqual(certificate);
      expect([events(), await listed()]).toEqual([[CERTIFICATE_ISSUED], ['Entrar a la obra']]);
    });

    it('also by whoever earned them before there was a certificate', async () => {
      const articleId = await article();
      await examOf(articleId, { certificate: false });
      await passed(articleId);
      await examOf(articleId);
      expect(await opened(articleId)).toMatchObject({ examNumber: 2, earnedOn: '2027-01-02' });
    });

    it('from a group, in the zone and with the look of the product they are of', async () => {
      await call('Escuela de facturas', BILLING);
      const articleId = await article('Emitir', BILLING);
      await examOf(articleId, { productId: BILLING });
      await passed(articleId, ANA, BILLING);
      expect(await opened(articleId, ofGroup)).toMatchObject({ academyName: 'Escuela de facturas', earnedOn: '2027-01-03', brand: brandOf(BILLING) });
    });

    it('and keep the day they were given, though the product moves to another zone', async () => {
      const [kept, left] = [await earned('Entrar'), await earned('Salir')];
      await opened(kept);
      zones.set(HELP, 'Asia/Tokyo');
      expect([(await opened(kept)).earnedOn, (await list.execute({ actor: customer() })).map(({ title, earnedOn }) => [title, earnedOn])]).toEqual(['2027-01-02', [['Entrar', '2027-01-02'], ['Salir', '2027-01-03']]]);
      expect(await opened(left)).toMatchObject({ earnedOn: '2027-01-03' });
    });

    it('by nobody who did not earn them', async () => {
      const [articleId, unread] = [await earned(), await article('Sin leer')];
      await examOf(unread);
      const walked = await course([unread]);
      for (const [actor, certificateId] of [[customer(BETO), articleId], [customer(ANA, FOREIGN), articleId], [admin, articleId], [customer(), unread], [customer(), walked], [customer(), id('ff')], [customer(), 'nada'], [customer(), '']] as const) {
        expectErr(await open.execute({ actor, certificateId }), CertificateNotFoundError);
      }
      await opened(articleId);
      expectErr(await open.execute({ actor: customer(ANA, FOREIGN), certificateId: articleId }), CertificateNotFoundError); // of a product they do not read now
    });

    it.each([['no name', undefined], ['an address in its place', 'ana@constructora.example']])('not while the product sends %s', async (_, name) => {
      const articleId = await earned();
      if (name === undefined) names.delete(ANA);
      else names.set(ANA, name);
      expectErr(await open.execute({ actor: customer(), certificateId: articleId }), CertificateNameMissingError);
      expect([events(), await listed()]).toEqual([[], ['Entrar a la obra']]);
    });

    it('as the other tab issued them, when both open them at once', async () => {
      const articleId = await earned();
      const save = certificates.save.bind(certificates);
      let first: string | undefined;
      certificates.save = async (certificate) => {
        if (first === undefined) {
          const other = expectOk(Certificate.issue({ ...certificate.toSnapshot(), name: 'Ana, en la otra pestaña' }, ctx(customer())));
          first = other.id;
          expectOk(await save(other));
        }
        return save(certificate);
      };
      expect(await opened(articleId)).toMatchObject({ name: 'Ana, en la otra pestaña', currentName: 'Ana Pérez' });
      expect([(await issuedOf(articleId)).id, events()]).toEqual([first, [CERTIFICATE_ISSUED]]);
    });

    it('never of somebody whose progress is being erased', async () => {
      const articleId = await earned();
      const erased = new OpenCertificate({ ...deps, progress: { of: (contactId, productIds) => progress.of(contactId, productIds), hold: () => Promise.resolve(false) } });
      expectErr(await erased.execute({ actor: customer(), certificateId: articleId }), CertificateNotFoundError);
      expect((await certificates.findOf(ANA, articleId)).isNone()).toBe(true);
    });
  });

  describe('are issued again', () => {
    const again = (certificateId: string, actor: ActorRef = customer()) => correct.execute({ actor, certificateId });

    it('with the name the product sends now, and all the rest as it was, also when it gives none any more', async () => {
      names.set(ANA, 'Ana Peres');
      const articleId = await earned();
      const before = await opened(articleId);
      names.set(ANA, 'Ana Pérez');
      expect(await opened(articleId)).toEqual({ ...before, currentName: 'Ana Pérez' });
      clock.advance({ minutes: 5 });
      await examOf(articleId, { enabled: false });
      expect(expectOk(await again(articleId.toUpperCase()))).toEqual({ ...before, name: 'Ana Pérez', currentName: 'Ana Pérez', issuedAt: clock.now() });
      expect(events()).toEqual([CERTIFICATE_ISSUED, CERTIFICATE_REISSUED]);
    });

    it('only when the name is another one', async () => {
      const articleId = await earned();
      const before = await opened(articleId);
      clock.advance({ minutes: 5 });
      expect([expectOk(await again(articleId)), events()]).toEqual([before, [CERTIFICATE_ISSUED]]);
    });

    it('never without a name to put on them, nor what was never issued', async () => {
      const articleId = await earned();
      expectErr(await again(articleId), CertificateNotFoundError);
      await opened(articleId);
      names.set(ANA, 'ana@constructora.example');
      expect((await opened(articleId)).currentName).toBeNull();
      expectErr(await again(articleId), CertificateNameMissingError);
      for (const [actor, certificateId] of [[customer(BETO), articleId], [customer(ANA, FOREIGN), articleId], [admin, articleId], [customer(), 'nada']] as const) expectErr(await again(certificateId, actor), CertificateNotFoundError);
    });
  });

  describe('are made public', () => {
    const turn = (certificateId: string, shared: boolean, actor: ActorRef = customer()) => share.execute({ actor, certificateId, shared });
    const linkOf = async (subjectId: string): Promise<CustomerCertificate['publicLink']> => (await opened(subjectId)).publicLink;
    const PRIVATE = { shared: false, url: null };

    it('by whoever they are of, once the product offers it, always under the same link', async () => {
      const articleId = await earned();
      expect(await linkOf(articleId)).toBeNull();
      await decide({ sharesCertificates: true });
      expect(await linkOf(articleId)).toEqual(PRIVATE);
      const made = expectOk(await turn(articleId.toUpperCase(), true));
      expect([made, made.publicLink]).toEqual([await opened(articleId), { shared: true, url: 'https://academia.example/code-1' }]);
      expect((await issuedOf(articleId)).toSnapshot().link).toEqual({ code: 'code-1', shared: true });
      expect(expectOk(await turn(articleId, false)).publicLink).toEqual(PRIVATE);
      expect(expectOk(await turn(articleId, true)).publicLink).toEqual({ shared: true, url: 'https://academia.example/code-1' });
      expect(events()).toEqual([CERTIFICATE_ISSUED, CERTIFICATE_SHARED, CERTIFICATE_UNSHARED, CERTIFICATE_SHARED]);
    });

    it('writes nothing when they are as they are asked to be', async () => {
      await decide({ sharesCertificates: true });
      const articleId = await earned();
      await opened(articleId);
      for (const shared of [false, true, true]) expectOk(await turn(articleId, shared));
      expect(events()).toEqual([CERTIFICATE_ISSUED, CERTIFICATE_SHARED]);
    });

    it('not while the product keeps them private; those that were say so, answer again when it offers it again, and can be made private meanwhile', async () => {
      const [one, other] = [await earned('Entrar'), await earned('Salir')];
      await opened(one);
      expectErr(await turn(one, true), CertificateLinkNotOfferedError);
      await decide({ sharesCertificates: true });
      for (const articleId of [one, other]) {
        await opened(articleId);
        expectOk(await turn(articleId, true));
      }
      await decide({ sharesCertificates: false });
      expect([await linkOf(one), await linkOf(other)]).toEqual([{ shared: true, url: null }, { shared: true, url: null }]);
      expect(expectOk(await turn(one, false)).publicLink).toBeNull();
      expectErr(await turn(other, true), CertificateLinkNotOfferedError);
      await decide({ sharesCertificates: true });
      expect([await linkOf(one), await linkOf(other)]).toEqual([PRIVATE, { shared: true, url: 'https://academia.example/code-2' }]);
    });

    it('not once they are annulled; one that was public still has its link, until its person makes it private', async () => {
      await decide({ sharesCertificates: true });
      const [one, other] = [await earned('Entrar'), await earned('Salir')];
      await opened(one);
      await opened(other);
      expectOk(await turn(other, true));
      for (const articleId of [one, other]) expectOk(await annul.execute({ actor: admin, certificateId: (await issuedOf(articleId)).id, reason: 'Error.' }));
      expect([await linkOf(one), await linkOf(other)]).toEqual([null, { shared: true, url: 'https://academia.example/code-1' }]);
      expectErr(await turn(one, true), CertificateAnnulledError);
      expect(expectOk(await turn(other, false)).publicLink).toBeNull();
    });

    it('by nobody else, and none that was never opened', async () => {
      await decide({ sharesCertificates: true });
      const articleId = await earned();
      expectErr(await turn(articleId, true), CertificateNotFoundError);
      await opened(articleId);
      for (const [actor, certificateId] of [[customer(BETO), articleId], [customer(ANA, FOREIGN), articleId], [admin, articleId], [customer(), 'nada']] as const) {
        for (const shared of [true, false]) expectErr(await turn(certificateId, shared, actor), CertificateNotFoundError);
      }
      expect(events()).toEqual([CERTIFICATE_ISSUED]);
    });
  });

  describe('are annulled', () => {
    const annulled = async (certificateId: string, actor: ActorRef = dojo('EDITOR'), reason = 'Se emitió por error.') => annul.execute({ actor, certificateId, reason });

    it.each([['an editor', dojo('EDITOR')], ['the administrator of the product', admin]])('by %s, with a reason; whoever had it sees when, and never why', async (_, actor) => {
      const articleId = await earned();
      await opened(articleId);
      const { id: certificateId } = await issuedOf(articleId);
      clock.advance({ minutes: 5 });
      expect(expectOk(await annulled(certificateId.toUpperCase(), actor))).toEqual({ id: certificateId, issuedAt: new Date('2027-01-03T02:00:00.000Z'), annulment: { at: clock.now(), reason: 'Se emitió por error.' } });
      const shown = await opened(articleId);
      expect([shown.annulledAt, JSON.stringify([shown, await list.execute({ actor: customer() })])]).toEqual([clock.now(), expect.not.stringContaining('por error')]);
      expect((await list.execute({ actor: customer() }))[0]?.annulledAt).toEqual(clock.now());
      expect(events()).toEqual([CERTIFICATE_ISSUED, CERTIFICATE_ANNULLED]);
    });

    it('for good: neither annulled again, nor issued again', async () => {
      const articleId = await earned();
      await opened(articleId);
      const { id: certificateId } = await issuedOf(articleId);
      expectOk(await annulled(certificateId));
      names.set(ANA, 'Ana María Pérez');
      expectErr(await annulled(certificateId), CertificateAnnulledError);
      expectErr(await correct.execute({ actor: customer(), certificateId: articleId }), CertificateAnnulledError);
      expect(await opened(articleId)).toMatchObject({ name: 'Ana Pérez', annulledAt: clock.now() });
    });

    /** Another change gets in before each of the first `times` that is saved. */
    const interrupted = (times: number, other: () => Promise<unknown>): void => {
      const save = certificates.save.bind(certificates);
      let left = times;
      certificates.save = async (certificate) => {
        if (left > 0) {
          left -= 1;
          certificates.save = save;
          await other();
          if (left > 0) interrupted(left, other);
        }
        return save(certificate);
      };
    };

    it('at the same moment that the name is corrected, whichever comes first', async () => {
      const [one, other] = [await earned('Entrar'), await earned('Salir')];
      for (const articleId of [one, other]) await opened(articleId);
      names.set(ANA, 'Ana María Pérez');
      interrupted(1, () => correct.execute({ actor: customer(), certificateId: one }));
      expectOk(await annulled((await issuedOf(one)).id));
      expect(await opened(one)).toMatchObject({ name: 'Ana María Pérez', annulledAt: clock.now() });
      const { id: certificateId } = await issuedOf(other);
      interrupted(1, () => annulled(certificateId));
      expectErr(await correct.execute({ actor: customer(), certificateId: other }), CertificateAnnulledError);
      expect(await opened(other)).toMatchObject({ name: 'Ana Pérez', annulledAt: clock.now() });
    });

    it('or not at all when it never stops changing', async () => {
      const articleId = await earned();
      await opened(articleId);
      let turn = 0;
      interrupted(3, () => {
        names.set(ANA, `Ana ${++turn}`);
        return correct.execute({ actor: customer(), certificateId: articleId });
      });
      expectErr(await annulled((await issuedOf(articleId)).id), ConcurrencyError);
      expect(await opened(articleId)).toMatchObject({ name: 'Ana 3', annulledAt: null });
    });

    it('not without a reason', async () => {
      const articleId = await earned();
      await opened(articleId);
      expect(expectErr(await annulled((await issuedOf(articleId)).id, admin, ' '), InvalidAnnulmentError).reason).toBe('REQUIRED');
    });

    it.each<[string, ActorRef]>([['an author', dojo('AUTHOR')], ['an editor of another product', dojo('EDITOR', BILLING)], ['whoever it is of', customer()]])('not by %s, who is told nothing of it', async (_, actor) => {
      const articleId = await earned();
      await opened(articleId);
      expectErr(await annulled((await issuedOf(articleId)).id, actor), CertificateNotFoundError);
      for (const unknown of [id('ff'), 'nada']) expectErr(await annulled(unknown), CertificateNotFoundError);
      expect(events()).toEqual([CERTIFICATE_ISSUED]);
    });
  });
});
