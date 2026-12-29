import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import { Err, None, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { wallOf } from '../../shared/kernel/zoned-time.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import { CertificateLinkNotOfferedError, CertificateNotFoundError } from '../domain/certificate.errors.js';
import type { CertificateAnnulledError, CertificateNameMissingError } from '../domain/certificate.errors.js';
import type { CertificateRepository } from '../domain/certificate.repository.js';
import type { CertificateSignature } from '../domain/certificate-design.js';
import { Certificate } from '../domain/certificate.js';
import type { CertificateFacts, CertificateSnapshot } from '../domain/certificate.js';
import { earnedCertificates } from '../domain/earned-certificates.js';
import type { CertifyingAcademy, EarnedCertificate } from '../domain/earned-certificates.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { CourseRepository } from '../domain/course.repository.js';
import type { LearningPathRepository } from '../domain/learning-path.repository.js';
import { personNameOf } from '../domain/person-name.js';
import { byTitle } from '../domain/topic-shelves.js';
import { changeCertificate } from './change-certificate.js';
import { progressOf } from './customer-courses.js';
import { lookOf } from './given-certificate.js';
import type { CertificateLook } from './given-certificate.js';
import type { CertificateLinks } from './ports/certificate-links.js';
import type { KnowledgeAppearanceDirectory } from './ports/knowledge-appearance.directory.js';
import type { KnowledgeCalendar } from './ports/knowledge-calendar.js';
import type { KnowledgeCustomerSource } from './ports/knowledge-customer.source.js';
import type { KnowledgeReaderNames } from './ports/knowledge-reader-names.js';
import type { LearningProgressStore } from './ports/learning-progress.store.js';

export interface CustomerCertificatesDeps {
  readonly certificates: Pick<CertificateRepository, 'findOf' | 'listOf' | 'save'>;
  readonly articles: Pick<ArticleRepository, 'listPublished'>;
  readonly courses: Pick<CourseRepository, 'listPublished'>;
  readonly learningPaths: Pick<LearningPathRepository, 'listPublished'>;
  readonly exams: Pick<ExamRepository, 'askedOfCourses' | 'certifyingArticles'>;
  readonly settings: Pick<KnowledgeSettingsRepository, 'academyNames' | 'of'>;
  readonly progress: Pick<LearningProgressStore, 'of' | 'hold'>;
  readonly customers: Pick<KnowledgeCustomerSource, 'academyOf' | 'reads'>;
  /** What the products call each person now. */
  readonly people: KnowledgeReaderNames;
  readonly appearances: KnowledgeAppearanceDirectory;
  readonly calendar: KnowledgeCalendar;
  readonly links: Pick<CertificateLinks, 'codeFor' | 'urlOf'>;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/** What a certificate says of what the customer did, issued or not. */
interface CertificateOffer extends Pick<CertificateFacts, 'kind' | 'title' | 'academyName' | 'examNumber' | 'earnedOn'> {
  /** That of the article, the course or the path it is of: a customer has one of each. */
  readonly id: string;
  /** `null` while it is valid. */
  readonly annulledAt: Date | null;
}

/** ADR-0170 §7, «Es público»: how its person left it. */
export interface CertificatePublicLink {
  readonly shared: boolean;
  /** Where its page answers; `null` while it does not: they keep it private, or their product keeps them all so. */
  readonly url: string | null;
}

/** What every certificate of a product takes from it. */
interface ProductLook extends CertificateLook, Pick<OfferedCertificate, 'signature'> {
  readonly offersLinks: boolean;
}

/** A certificate as the list has it, also before it is issued: enough to draw it, as its product has them look now. */
export interface OfferedCertificate extends CertificateOffer, CertificateLook {
  /** The name it was issued with; before it is, what the product calls them now; `null` without one. */
  readonly name: string | null;
  /** Who signed it; before it is issued, who would; `null` without one, and once it is annulled. */
  readonly signature: CertificateSignature | null;
  /** `null` while there is nothing to decide: it is private, and the product offers no link or it was annulled. */
  readonly publicLink: CertificatePublicLink | null;
}

export interface CustomerCertificate extends OfferedCertificate {
  /** The name it was issued with. */
  readonly name: string;
  /** What the product calls them now, which it can be issued again with; `null` while it sends no name. */
  readonly currentName: string | null;
  readonly issuedAt: Date;
}

type Held = CertificateSnapshot | EarnedCertificate;

/** ADR-0170 §7: what the person has, each once: what was issued, as it was, and what they earned and never opened. */
export function heldBy(issued: readonly CertificateSnapshot[], earned: readonly EarnedCertificate[]): readonly Held[] {
  const has = new Set(issued.map(({ subjectId }) => subjectId));
  return [...issued, ...earned.filter(({ subjectId }) => !has.has(subjectId))];
}

/** The academies of these products that have a name, by what gives a certificate in them now. */
async function certifyingAcademyOf({ articles, courses, learningPaths, exams, settings }: Pick<CustomerCertificatesDeps, 'articles' | 'courses' | 'learningPaths' | 'exams' | 'settings'>, productIds: readonly string[]): Promise<CertifyingAcademy> {
  const names = await settings.academyNames(productIds);
  const named = [...names.keys()];
  const [read, certifying, published, asked, paths] = await Promise.all([
    Promise.all(named.map(async (productId) => [productId, await articles.listPublished(productId)] as const)),
    exams.certifyingArticles(named),
    courses.listPublished(named),
    exams.askedOfCourses(named),
    learningPaths.listPublished(named),
  ]);
  return { names, articles: new Map(read), certifying, courses: published, exams: asked, learningPaths: paths };
}

/** What the customer earned in every product they read. */
async function earnedBy(deps: Pick<CustomerCertificatesDeps, 'articles' | 'courses' | 'learningPaths' | 'exams' | 'settings' | 'progress'>, actor: ActorRef, productIds: readonly string[]): Promise<readonly EarnedCertificate[]> {
  const [academy, progress] = await Promise.all([certifyingAcademyOf(deps, productIds), progressOf(deps.progress, actor, productIds)]);
  return earnedCertificates(academy, progress);
}

/** The day an instant is in a zone, in ISO form. */
const dayIn = (timeZone: string, at: Date): string => new Date(wallOf(timeZone, at.getTime())).toISOString().slice(0, 10);

const offerOf = (held: Held, earnedOn: string): CertificateOffer => ({
  id: held.subjectId,
  kind: held.kind,
  title: held.title,
  academyName: held.academyName,
  examNumber: held.examNumber,
  earnedOn,
  annulledAt: 'annulment' in held ? (held.annulment?.at ?? null) : null,
});

/** What is asked of each product, once however many of these are of it. */
const byProduct = async <T>(of: readonly { readonly productId: string }[], ask: (productId: string) => Promise<T>): Promise<ReadonlyMap<string, T>> =>
  new Map(await Promise.all([...new Set(of.map(({ productId }) => productId))].map(async (productId) => [productId, await ask(productId)] as const)));

const nameOf = async (people: KnowledgeReaderNames, contactId: string): Promise<string> => (await people.namesOf([contactId])).get(contactId)?.name ?? '';

/** One that was never opened is not shared, nor annulled. */
function publicLinkOf(links: Pick<CertificateLinks, 'urlOf'>, held: Held, offered: boolean): CertificatePublicLink | null {
  const link = 'link' in held ? held.link : null;
  if (link?.shared === true) return { shared: true, url: offered ? links.urlOf(link.code) : null };
  return offered && !('annulment' in held && held.annulment !== null) ? { shared: false, url: null } : null;
}

type ViewDeps = Pick<CustomerCertificatesDeps, 'people' | 'appearances' | 'settings' | 'links'>;

async function viewOf({ people, appearances, settings, links }: ViewDeps, certificate: CertificateSnapshot): Promise<CustomerCertificate> {
  const { productId, contactId, name, issuedAt } = certificate;
  const [current, appearance, kept] = await Promise.all([nameOf(people, contactId), appearances.appearanceOf(productId), settings.of(productId)]);
  const offer = offerOf(certificate, certificate.earnedOn);
  const signature = offer.annulledAt === null ? certificate.signature : null;
  return { ...offer, name, currentName: personNameOf(current) ?? null, ...lookOf(kept.certificate, appearance), signature, issuedAt, publicLink: publicLinkOf(links, certificate, kept.values.sharesCertificates) };
}

/** The one issued to the customer, while they read the product it is of. */
async function issuedTo({ certificates, customers }: Pick<CustomerCertificatesDeps, 'certificates' | 'customers'>, actor: ActorRef, subjectId: string): Promise<Option<Certificate>> {
  if (actor.type !== 'CONTACT') return None;
  const found = await certificates.findOf(actor.contactId, subjectId);
  return found.isSome() && (await customers.reads(actor, found.unwrap().productId)) ? found : None;
}

/** ADR-0170 §8: «Mis certificados», the last one first. Those they earned are here before they are issued, which is what opening one does. */
export class ListCustomerCertificates {
  constructor(private readonly deps: Omit<CustomerCertificatesDeps, 'unitOfWork' | 'contexts'>) {}

  async execute({ actor }: { readonly actor: ActorRef }): Promise<readonly OfferedCertificate[]> {
    const academy = await this.deps.customers.academyOf(actor);
    if (actor.type !== 'CONTACT' || academy.isNone()) return [];
    const { productIds } = academy.unwrap();
    const [issued, earned] = await Promise.all([this.deps.certificates.listOf(actor.contactId, productIds), earnedBy(this.deps, actor, productIds)]);
    const held = heldBy(issued, earned);
    const [zones, products, current] = await Promise.all([
      byProduct(earned, (productId) => this.deps.calendar.timeZoneOf(productId)),
      byProduct(held, async (productId) => {
        const [appearance, kept] = await Promise.all([this.deps.appearances.appearanceOf(productId), this.deps.settings.of(productId)]);
        return { ...lookOf(kept.certificate, appearance), offersLinks: kept.values.sharesCertificates, signature: kept.certificate?.signature ?? null };
      }),
      held.some((one) => !('name' in one)) ? nameOf(this.deps.people, actor.contactId) : '',
    ]);
    return held
      .map((one) => {
        // Every product of what is held was asked for just above.
        const { design, brand, offersLinks, signature: signing } = products.get(one.productId) as ProductLook;
        const offer = offerOf(one, 'earnedOn' in one ? one.earnedOn : dayIn(zones.get(one.productId) ?? 'UTC', one.earnedAt));
        const name = 'name' in one ? one.name : (personNameOf(current) ?? null);
        const signature = offer.annulledAt !== null ? null : 'signature' in one ? one.signature : signing;
        return { at: one.earnedAt.getTime(), offer: { ...offer, name, brand, design, signature, publicLink: publicLinkOf(this.deps.links, one, offersLinks) } };
      })
      .sort((a, b) => b.at - a.at || byTitle(a.offer, b.offer))
      .map(({ offer }) => offer);
  }
}

export interface CustomerCertificateCommand {
  readonly actor: ActorRef;
  /** The article, the course or the path it is of. */
  readonly certificateId: string;
  readonly correlationId?: string | undefined;
}

/**
 * ADR-0170 §7: the customer opens a certificate, which issues it the first time, with the name their product sends. Two tabs that open it at once leave one. Nobody has one of what they did not
 * do, and none is left of somebody whose progress is erased at the same moment (§10). What they may not have, or do not know of, is the same not found.
 */
export class OpenCertificate {
  constructor(private readonly deps: CustomerCertificatesDeps) {}

  async execute({ actor, certificateId, correlationId }: CustomerCertificateCommand): Promise<Result<CustomerCertificate, CertificateNotFoundError | CertificateNameMissingError>> {
    const issued = await issuedTo(this.deps, actor, certificateId);
    if (issued.isSome()) return Ok(await viewOf(this.deps, issued.unwrap().toSnapshot()));
    const [subjectId, academy] = [canonicalUuid(certificateId), await this.deps.customers.academyOf(actor)];
    if (actor.type !== 'CONTACT' || subjectId === undefined || academy.isNone()) return Err(new CertificateNotFoundError());
    const { contactId } = actor;
    const earned = (await earnedBy(this.deps, actor, academy.unwrap().productIds)).find((one) => one.subjectId === subjectId);
    if (earned === undefined) return Err(new CertificateNotFoundError());
    const [name, timeZone] = await Promise.all([nameOf(this.deps.people, contactId), this.deps.calendar.timeZoneOf(earned.productId)]);
    const signature = (await this.deps.settings.of(earned.productId)).certificate?.signature ?? null;
    const written = Certificate.issue({ ...earned, earnedOn: dayIn(timeZone, earned.earnedAt), contactId, name, signature }, this.deps.contexts.create({ actor, correlationId }));
    if (written.isErr()) return Err(written.unwrapErr());
    const certificate = written.unwrap();
    const saved = await this.deps.unitOfWork.run<void, CertificateNotFoundError | ConcurrencyError>(async () =>
      (await this.deps.progress.hold(contactId, earned.productId)) ? this.deps.certificates.save(certificate) : Err(new CertificateNotFoundError()),
    );
    if (saved.isOk()) return Ok(await viewOf(this.deps, certificate.toSnapshot()));
    const winner = await issuedTo(this.deps, actor, subjectId); // the other tab's; none when their progress is gone
    return winner.isSome() ? Ok(await viewOf(this.deps, winner.unwrap().toSnapshot())) : Err(new CertificateNotFoundError());
  }
}

/** ADR-0170 §7: the name of the person is the one their product sends: once it is corrected there, the certificate is issued again with it. It takes nothing else: they earned it already. */
export class CorrectCertificateName {
  constructor(private readonly deps: ViewDeps & Pick<CustomerCertificatesDeps, 'certificates' | 'customers' | 'contexts'>) {}

  async execute({ actor, certificateId, correlationId }: CustomerCertificateCommand): Promise<Result<CustomerCertificate, CertificateNotFoundError | CertificateNameMissingError | CertificateAnnulledError | ConcurrencyError>> {
    if (actor.type !== 'CONTACT') return Err(new CertificateNotFoundError());
    const { certificates, people, contexts } = this.deps;
    const name = await nameOf(people, actor.contactId);
    const corrected = await changeCertificate(certificates, () => issuedTo(this.deps, actor, certificateId), (certificate) => certificate.correctName(name, contexts.create({ actor, correlationId })));
    return corrected.isErr() ? Err(corrected.unwrapErr()) : Ok(await viewOf(this.deps, corrected.unwrap()));
  }
}

export interface ShareCertificateCommand extends CustomerCertificateCommand {
  /** Public, or private. */
  readonly shared: boolean;
}

/** ADR-0170 §7, «Es público»: its person says so, of each one. The product has to offer it, and it answers while both do; making it private again takes nothing. */
export class ShareCertificate {
  constructor(private readonly deps: ViewDeps & Pick<CustomerCertificatesDeps, 'certificates' | 'customers' | 'contexts'>) {}

  async execute({ actor, certificateId, shared, correlationId }: ShareCertificateCommand): Promise<Result<CustomerCertificate, CertificateNotFoundError | CertificateLinkNotOfferedError | CertificateAnnulledError | ConcurrencyError>> {
    const { certificates, settings, links, contexts } = this.deps;
    const turn = async (certificate: Certificate): Promise<Result<void, CertificateLinkNotOfferedError | CertificateAnnulledError>> => {
      const ctx = contexts.create({ actor, correlationId });
      if (!shared) return certificate.unshare(ctx);
      if (!(await settings.of(certificate.productId)).values.sharesCertificates) return Err(new CertificateLinkNotOfferedError());
      return certificate.share(() => links.codeFor(actor.tenantId), ctx);
    };
    const turned = await changeCertificate(certificates, () => issuedTo(this.deps, actor, certificateId), turn);
    return turned.isErr() ? Err(turned.unwrapErr()) : Ok(await viewOf(this.deps, turned.unwrap()));
  }
}
