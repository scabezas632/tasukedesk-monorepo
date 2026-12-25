import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import type { ConcurrencyError } from '../../shared/kernel/domain-error.js';
import type { PublicPageAppearance } from '../../shared/kernel/public-page-appearance.js';
import { Err, None, Ok } from '../../shared/kernel/result.js';
import type { Option, Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { wallOf } from '../../shared/kernel/zoned-time.js';
import type { ArticleRepository } from '../domain/article.repository.js';
import { CertificateNotFoundError } from '../domain/certificate.errors.js';
import type { CertificateAnnulledError, CertificateNameMissingError } from '../domain/certificate.errors.js';
import type { CertificateRepository } from '../domain/certificate.repository.js';
import { Certificate, certificateNameOf } from '../domain/certificate.js';
import type { CertificateFacts, CertificateSnapshot } from '../domain/certificate.js';
import { earnedCertificates } from '../domain/earned-certificates.js';
import type { CertifyingAcademy, EarnedCertificate } from '../domain/earned-certificates.js';
import type { ExamRepository } from '../domain/exam.repository.js';
import type { KnowledgeSettingsRepository } from '../domain/knowledge-settings.repository.js';
import type { LearningPathRepository } from '../domain/learning-path.repository.js';
import { byTitle } from '../domain/topic-shelves.js';
import { changeCertificate } from './change-certificate.js';
import { progressOf } from './customer-paths.js';
import type { KnowledgeAppearanceDirectory } from './ports/knowledge-appearance.directory.js';
import type { KnowledgeCustomerSource } from './ports/knowledge-customer.source.js';
import type { KnowledgeReaderNames } from './ports/knowledge-reader-names.js';
import type { LearningProgressStore } from './ports/learning-progress.store.js';

export interface CustomerCertificatesDeps {
  readonly certificates: Pick<CertificateRepository, 'findOf' | 'listOf' | 'save'>;
  readonly articles: Pick<ArticleRepository, 'listPublished'>;
  readonly paths: Pick<LearningPathRepository, 'listPublished'>;
  readonly exams: Pick<ExamRepository, 'askedOfPaths' | 'certifyingArticles'>;
  readonly settings: Pick<KnowledgeSettingsRepository, 'academyNames'>;
  readonly progress: Pick<LearningProgressStore, 'of' | 'hold'>;
  readonly customers: Pick<KnowledgeCustomerSource, 'academyOf' | 'reads'>;
  /** What the products call each person now. */
  readonly people: KnowledgeReaderNames;
  readonly appearances: KnowledgeAppearanceDirectory;
  readonly unitOfWork: UnitOfWork;
  readonly contexts: DomainContextFactory;
}

/** A certificate before opening it, also before it is issued. */
export interface OfferedCertificate extends Pick<CertificateFacts, 'kind' | 'title' | 'academyName' | 'examNumber'> {
  /** That of the article or the path it is of: a customer has one of each. */
  readonly id: string;
  /** The day it was where the product is, in ISO form. */
  readonly earnedOn: string;
  /** `null` while it is valid. */
  readonly annulledAt: Date | null;
}

export interface CustomerCertificate extends OfferedCertificate {
  /** The name it was issued with. */
  readonly name: string;
  /** What the product calls them now, which it can be issued again with; `null` while it sends no name. */
  readonly currentName: string | null;
  readonly logo: PublicPageAppearance['logo'];
  readonly issuedAt: Date;
}

type Held = CertificateSnapshot | EarnedCertificate;

/** ADR-0170 §7: what the person has, each once: what was issued, as it was, and what they earned and never opened. */
export function heldBy(issued: readonly CertificateSnapshot[], earned: readonly EarnedCertificate[]): readonly Held[] {
  const has = new Set(issued.map(({ subjectId }) => subjectId));
  return [...issued, ...earned.filter(({ subjectId }) => !has.has(subjectId))];
}

/** The academies of these products that have a name, by what gives a certificate in them now. */
async function certifyingAcademyOf({ articles, paths, exams, settings }: Pick<CustomerCertificatesDeps, 'articles' | 'paths' | 'exams' | 'settings'>, productIds: readonly string[]): Promise<CertifyingAcademy> {
  const names = await settings.academyNames(productIds);
  const named = [...names.keys()];
  const [read, certifying, published, asked] = await Promise.all([
    Promise.all(named.map(async (productId) => [productId, await articles.listPublished(productId)] as const)),
    exams.certifyingArticles(named),
    paths.listPublished(named),
    exams.askedOfPaths(named),
  ]);
  return { names, articles: new Map(read), certifying, paths: published, exams: asked };
}

/** What the customer earned in every product they read. */
async function earnedBy(deps: Pick<CustomerCertificatesDeps, 'articles' | 'paths' | 'exams' | 'settings' | 'progress'>, actor: ActorRef, productIds: readonly string[]): Promise<readonly EarnedCertificate[]> {
  const [academy, progress] = await Promise.all([certifyingAcademyOf(deps, productIds), progressOf(deps.progress, actor, productIds)]);
  return earnedCertificates(academy, progress);
}

const offerOf = (held: Held, timeZone: string): OfferedCertificate => ({
  id: held.subjectId,
  kind: held.kind,
  title: held.title,
  academyName: held.academyName,
  examNumber: held.examNumber,
  earnedOn: new Date(wallOf(timeZone, held.earnedAt.getTime())).toISOString().slice(0, 10),
  annulledAt: 'annulment' in held ? (held.annulment?.at ?? null) : null,
});

const nameOf = async (people: KnowledgeReaderNames, contactId: string): Promise<string> => (await people.namesOf([contactId])).get(contactId)?.name ?? '';

async function viewOf({ people, appearances }: Pick<CustomerCertificatesDeps, 'people' | 'appearances'>, certificate: CertificateSnapshot): Promise<CustomerCertificate> {
  const [current, { logo, timeZone }] = await Promise.all([nameOf(people, certificate.contactId), appearances.appearanceOf(certificate.productId)]);
  return { ...offerOf(certificate, timeZone), name: certificate.name, currentName: certificateNameOf(current) ?? null, logo, issuedAt: certificate.issuedAt };
}

/** The one issued to the customer, while they read the product it is of. */
async function issuedTo({ certificates, customers }: Pick<CustomerCertificatesDeps, 'certificates' | 'customers'>, actor: ActorRef, subjectId: string): Promise<Option<Certificate>> {
  if (actor.type !== 'CONTACT') return None;
  const found = await certificates.findOf(actor.contactId, subjectId);
  return found.isSome() && (await customers.reads(actor, found.unwrap().productId)) ? found : None;
}

/** ADR-0170 §8: «Mis certificados», the last one first. Those they earned are here before they are issued, which is what opening one does. */
export class ListCustomerCertificates {
  constructor(private readonly deps: Omit<CustomerCertificatesDeps, 'people' | 'unitOfWork' | 'contexts'>) {}

  async execute({ actor }: { readonly actor: ActorRef }): Promise<readonly OfferedCertificate[]> {
    const academy = await this.deps.customers.academyOf(actor);
    if (actor.type !== 'CONTACT' || academy.isNone()) return [];
    const { productIds } = academy.unwrap();
    const [issued, earned] = await Promise.all([this.deps.certificates.listOf(actor.contactId, productIds), earnedBy(this.deps, actor, productIds)]);
    const held = heldBy(issued, earned);
    const zones = new Map(
      await Promise.all([...new Set(held.map(({ productId }) => productId))].map(async (productId) => [productId, (await this.deps.appearances.appearanceOf(productId)).timeZone] as const)),
    );
    return held
      .map((certificate) => ({ at: certificate.earnedAt.getTime(), offer: offerOf(certificate, zones.get(certificate.productId) ?? 'UTC') }))
      .sort((a, b) => b.at - a.at || byTitle(a.offer, b.offer))
      .map(({ offer }) => offer);
  }
}

export interface CustomerCertificateCommand {
  readonly actor: ActorRef;
  /** The article or the path it is of. */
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
    const written = Certificate.issue({ ...earned, contactId, name: await nameOf(this.deps.people, contactId) }, this.deps.contexts.create({ actor, correlationId }));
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
  constructor(private readonly deps: Pick<CustomerCertificatesDeps, 'certificates' | 'customers' | 'people' | 'appearances' | 'contexts'>) {}

  async execute({ actor, certificateId, correlationId }: CustomerCertificateCommand): Promise<Result<CustomerCertificate, CertificateNotFoundError | CertificateNameMissingError | CertificateAnnulledError | ConcurrencyError>> {
    if (actor.type !== 'CONTACT') return Err(new CertificateNotFoundError());
    const { certificates, people, contexts } = this.deps;
    const name = await nameOf(people, actor.contactId);
    const corrected = await changeCertificate(certificates, () => issuedTo(this.deps, actor, certificateId), (certificate) => certificate.correctName(name, contexts.create({ actor, correlationId })));
    return corrected.isErr() ? Err(corrected.unwrapErr()) : Ok(await viewOf(this.deps, corrected.unwrap()));
  }
}
