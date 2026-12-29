import { knowledgeEventSchemas } from '@tasuke/contracts';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '../../../../test/fakes/fake-clock.js';
import { FakeIdGenerator } from '../../../../test/fakes/fake-id-generator.js';
import { expectErr, expectOk } from '../../../../test/support/result.js';
import { TEST_TENANT_ID } from '../../../../test/support/tenant.js';
import type { ActorRef } from '../../../shared/kernel/actor-ref.js';
import { DefaultDomainContextFactory } from '../../../shared/kernel/domain-context.js';
import { CertificateAnnulledError, CertificateNameMissingError, InvalidAnnulmentError } from '../certificate.errors.js';
import { Certificate, CERTIFICATE_ANNULLED, CERTIFICATE_ISSUED, CERTIFICATE_REISSUED, CERTIFICATE_SHARED, CERTIFICATE_UNSHARED, MAX_ANNULMENT_REASON } from '../certificate.js';
import type { CertificateFacts } from '../certificate.js';

const id = (suffix: string): string => `00000000-0000-7000-8000-0000000000${suffix}`;
const [PRODUCT, EDITH, ANA, ARTICLE, COURSE] = [id('aa'), id('e0'), id('e1'), id('a1'), id('b1')];

const customer: ActorRef = { type: 'CONTACT', tenantId: TEST_TENANT_ID, contactId: ANA, productId: PRODUCT, companyScope: false };
const editor: ActorRef = { type: 'AGENT', tenantId: TEST_TENANT_ID, agentId: EDITH, tenantAdmin: false, memberships: [], knowledgeMemberships: [{ productId: PRODUCT, role: 'EDITOR' }], teamIds: [] };
const clock = new FakeClock(new Date('2027-01-05T12:00:00.000Z'));
const contexts = new DefaultDomainContextFactory(clock, new FakeIdGenerator());
const ctx = (actor: ActorRef = customer) => contexts.create({ actor, correlationId: 'corr-1' });

const passedOn = new Date('2027-01-03T12:00:00.000Z');
const facts = (overrides: Partial<CertificateFacts> = {}): CertificateFacts => ({
  productId: PRODUCT, contactId: ANA, kind: 'ARTICLE', subjectId: ARTICLE, name: 'Ana Pérez', title: 'Entrar a la obra', academyName: 'Academia Libro de Obra', examNumber: 2, earnedAt: passedOn, earnedOn: '2027-01-03', signature: null, ...overrides,
});
const issued = (overrides: Partial<CertificateFacts> = {}): Certificate => {
  const certificate = expectOk(Certificate.issue(facts(overrides), ctx()));
  certificate.pullEvents();
  return certificate;
};
/** What a link of it would have at the end of its address. */
const CODE = 'c'.repeat(43);
const shared = (): Certificate => {
  const certificate = issued();
  expectOk(certificate.share(() => CODE, ctx()));
  certificate.pullEvents();
  return certificate;
};
const annulled = (certificate = issued()): Certificate => {
  expectOk(certificate.annul('Se emitió por error.', ctx(editor)));
  certificate.pullEvents();
  return certificate;
};

/** ADR-0170 §7: that the account of a person passed an exam or finished a course, as everything was called that day. */
describe('Certificate', () => {
  it('keeps who, what and when as they were called that day, and tells of it with ids only', () => {
    for (const [overrides, subject] of [[{}, { articleId: ARTICLE }], [{ kind: 'COURSE', subjectId: COURSE, examNumber: null }, { courseId: COURSE }], [{ kind: 'PATH', subjectId: COURSE, examNumber: null }, { learningPathId: COURSE }]] as const) {
      const certificate = expectOk(Certificate.issue(facts({ ...overrides, name: ' Ana Pérez ' }), ctx()));
      expect(certificate.toSnapshot()).toEqual({ id: certificate.id, version: 0, ...facts(overrides), issuedAt: clock.now(), annulment: null, link: null });
      const [event, ...rest] = certificate.pullEvents();
      expect([event?.type, event?.aggregateType, event?.aggregateId, event?.productId, event?.actor, rest]).toEqual([CERTIFICATE_ISSUED, 'Certificate', certificate.id, PRODUCT, { type: 'CONTACT', id: ANA }, []]);
      expect(event?.payload).toEqual({ certificateId: certificate.id, productId: PRODUCT, contactId: ANA, ...subject });
      expect(knowledgeEventSchemas[CERTIFICATE_ISSUED].safeParse(event?.payload).success).toBe(true);
    }
  });

  it.each([
    ['nothing', '  '],
    ['nothing that can be seen', '\u200B'],
    ['signs alone', '- . -'],
    ['an address', 'ana.perez@constructora.example'],
    ['a name with an address', 'Ana Pérez <ana.perez@constructora.example>'],
    ['two lines', 'Ana\nPérez'],
  ])('is not given to somebody whose name is %s', (_, name) => {
    expectErr(Certificate.issue(facts({ name }), ctx()), CertificateNameMissingError);
    const certificate = issued();
    expectErr(certificate.correctName(name, ctx()), CertificateNameMissingError);
    expect([certificate.toSnapshot().name, certificate.pullEvents()]).toEqual(['Ana Pérez', []]);
  });

  it('is issued again with the name corrected, and nothing else', () => {
    const certificate = issued({ name: 'Ana Peres' });
    clock.advance({ minutes: 5 });
    expectOk(certificate.correctName(' Ana Pérez ', ctx()));
    expect(certificate.toSnapshot()).toEqual({ id: certificate.id, version: 0, ...facts(), issuedAt: clock.now(), annulment: null, link: null });
    const [event, ...rest] = certificate.pullEvents();
    expect([event?.type, event?.payload, rest]).toEqual([CERTIFICATE_REISSUED, { certificateId: certificate.id, productId: PRODUCT, contactId: ANA, articleId: ARTICLE }, []]);
    expect(knowledgeEventSchemas[CERTIFICATE_REISSUED].safeParse(event?.payload).success).toBe(true);
  });

  it('is not issued again when the name is the one it has', () => {
    const certificate = issued();
    const { issuedAt } = certificate.toSnapshot();
    clock.advance({ minutes: 5 });
    expectOk(certificate.correctName('Ana Pérez ', ctx()));
    expect([certificate.toSnapshot().issuedAt, certificate.pullEvents()]).toEqual([issuedAt, []]);
  });

  it('is annulled with a reason, which no event tells', () => {
    const certificate = issued();
    clock.advance({ minutes: 5 });
    expectOk(certificate.annul(' Se emitió por error. ', ctx(editor)));
    expect(certificate.toSnapshot()).toMatchObject({ ...facts(), annulment: { at: clock.now(), by: EDITH, reason: 'Se emitió por error.' } });
    const [event, ...rest] = certificate.pullEvents();
    expect([event?.type, event?.payload, rest]).toEqual([CERTIFICATE_ANNULLED, { certificateId: certificate.id, productId: PRODUCT, contactId: ANA, articleId: ARTICLE }, []]);
    expect(knowledgeEventSchemas[CERTIFICATE_ANNULLED].safeParse(event?.payload).success).toBe(true);
  });

  it.each([
    ['no reason', '  ', 'REQUIRED'],
    ['a reason of two lines', 'Uno\nDos', 'INVALID'],
    ['a reason of two lines, as other systems part them', 'Uno\u2028Dos', 'INVALID'],
    ['a reason that is too long', 'x'.repeat(MAX_ANNULMENT_REASON + 1), 'TOO_LONG'],
  ])('is not annulled with %s', (_, text, reason) => {
    const certificate = issued();
    expect(expectErr(certificate.annul(text, ctx(editor)), InvalidAnnulmentError)).toMatchObject({ problemField: { field: 'reason', reason } });
    expect([certificate.toSnapshot().annulment, certificate.pullEvents()]).toEqual([null, []]);
  });

  it('stays annulled: neither annulled again nor issued again', () => {
    const certificate = annulled();
    const before = certificate.toSnapshot();
    expectErr(certificate.annul('Otra vez', ctx(editor)), CertificateAnnulledError);
    expectErr(certificate.correctName('Ana María Pérez', ctx()), CertificateAnnulledError);
    expect([certificate.toSnapshot(), certificate.pullEvents()]).toEqual([before, []]);
  });

  it('is public only when its person makes it so, always under the link they gave the first time', () => {
    const certificate = issued();
    const told = (type: string): void => {
      const [event, ...rest] = certificate.pullEvents();
      expect([event?.type, event?.actor, event?.payload, rest]).toEqual([type, { type: 'CONTACT', id: ANA }, { certificateId: certificate.id, productId: PRODUCT, contactId: ANA, articleId: ARTICLE }, []]);
      expect(knowledgeEventSchemas[type as typeof CERTIFICATE_SHARED].safeParse(event?.payload).success).toBe(true);
    };
    expectOk(certificate.share(() => CODE, ctx()));
    expect(certificate.toSnapshot()).toMatchObject({ ...facts(), link: { code: CODE, shared: true } });
    told(CERTIFICATE_SHARED);
    expectOk(certificate.unshare(ctx()));
    expect(certificate.toSnapshot().link).toEqual({ code: CODE, shared: false });
    told(CERTIFICATE_UNSHARED);
    expectOk(certificate.share(() => 'another', ctx()));
    expect(certificate.toSnapshot().link).toEqual({ code: CODE, shared: true });
    told(CERTIFICATE_SHARED);
  });

  it('records nothing when it was already public, or already private', () => {
    for (const [certificate, again] of [[shared(), (one: Certificate) => one.share(() => 'another', ctx())], [issued(), (one: Certificate) => one.unshare(ctx())]] as const) {
      const before = certificate.toSnapshot();
      expectOk(again(certificate));
      expect([certificate.toSnapshot(), certificate.pullEvents()]).toEqual([before, []]);
    }
  });

  it('keeps its link when it is issued again, and when it is annulled', () => {
    const certificate = shared();
    expectOk(certificate.correctName('Ana María Pérez', ctx()));
    expect(certificate.toSnapshot().link).toEqual({ code: CODE, shared: true });
    expect(annulled(certificate).toSnapshot().link).toEqual({ code: CODE, shared: true });
  });

  it('is not made public once it is annulled, and one that was can be made private', () => {
    expectErr(annulled().share(() => CODE, ctx()), CertificateAnnulledError);
    const certificate = annulled(shared());
    expectOk(certificate.unshare(ctx()));
    expect([certificate.toSnapshot().link, certificate.pullEvents().map(({ type }) => type)]).toEqual([{ code: CODE, shared: false }, [CERTIFICATE_UNSHARED]]);
    expectErr(certificate.share(() => CODE, ctx()), CertificateAnnulledError);
  });

  it('comes back from its snapshot as it was', () => {
    for (const certificate of [issued({ kind: 'COURSE', subjectId: COURSE, examNumber: null }), annulled(), shared()]) expect(Certificate.fromSnapshot(certificate.toSnapshot()).toSnapshot()).toEqual(certificate.toSnapshot());
  });
});
