import type { EventRecorder } from '../../shared/application/event-recorder.js';
import type { UnitOfWork } from '../../shared/application/unit-of-work.js';
import { roleIn } from '../../shared/kernel/actor-ref.js';
import type { ActorRef } from '../../shared/kernel/actor-ref.js';
import type { DomainContextFactory } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import type { IdGenerator } from '../../shared/kernel/id-generator.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';
import { latestPerArticle, READINGS_OF_CONTACT, TICKET_OPENED_AFTER_MS } from '../domain/article-reading.js';
import type { ArticleReading, ReadingPlace } from '../domain/article-reading.js';
import { ArticleNotAllowedError, ArticleNotFoundError } from '../domain/article.errors.js';
import type { ArticleRepository, ArticleVersionRepository } from '../domain/article.repository.js';
import type { ArticleLanguage } from '../domain/article.js';
import type { CertificateRepository } from '../domain/certificate.repository.js';
import { readableBy } from './customer-articles.js';
import type { CustomerArticlesDeps } from './customer-articles.js';
import type { KnowledgeAccessPolicy } from './knowledge-access.policy.js';
import type { ArticleReadingStore } from './ports/article-reading.store.js';
import type { ExamAttemptStore } from './ports/exam-attempt.store.js';
import type { KnowledgeProductDirectory } from './ports/knowledge-product.directory.js';
import type { KnowledgeReaderDirectory } from './ports/knowledge-reader.directory.js';
import type { LearningProgressStore } from './ports/learning-progress.store.js';

const dayBefore = (at: Date): Date => new Date(at.getTime() - TICKET_OPENED_AFTER_MS);

export interface RecordArticleReadingCommand {
  readonly actor: ActorRef;
  readonly articleId: string;
  readonly place: ReadingPlace;
  /** Their answer to «¿Resolvió tu consulta?», or to «¿Te sirvió?» in the academy; absent when they only opened the article. */
  readonly resolved?: boolean | undefined;
  /** The language they read in. What is kept is the one the article is shown to them in (ADR-0172 §7). */
  readonly language?: ArticleLanguage | undefined;
}

/**
 * ADR-0170 §3, §4: the customer opened an article, or answered what it asks them. What they could not read is the same not found as reading it. The product knows them before anything is
 * kept of them (§10): no reading is ever left of somebody its administrator cannot find to erase it.
 */
export class RecordArticleReading {
  constructor(
    private readonly deps: Pick<CustomerArticlesDeps, 'articles' | 'customers' | 'clock'> & {
      readonly readers: KnowledgeReaderDirectory;
      readonly readings: Pick<ArticleReadingStore, 'record'>;
      readonly ids: IdGenerator;
    },
  ) {}

  async execute({ actor, articleId, place, resolved, language }: RecordArticleReadingCommand): Promise<Result<void, ArticleNotFoundError>> {
    const found = await readableBy(this.deps, actor, articleId);
    if (found.isNone() || actor.type !== 'CONTACT') return Err(new ArticleNotFoundError());
    const [article, { contactId }] = [found.unwrap(), actor];
    const { id, productId } = article;
    await this.deps.readers.markKnownIn(contactId, productId);
    const at = this.deps.clock.now();
    await this.deps.readings.record({ id: this.deps.ids.next(), productId, contactId, articleId: id, place, language: article.publishedIn(language)?.content.language, at, since: dayBefore(at), resolved });
    return Ok(undefined);
  }
}

/** ADR-0170 §4, §11: a customer opened a ticket, which `knowledge` learns from the event `ticketing` publishes. What they read in the day before it is told next to that ticket. */
export class LinkReadingsToTicket {
  constructor(private readonly readings: Pick<ArticleReadingStore, 'linkTicket'>) {}

  execute({ openedAt, ...ticket }: { readonly ticketId: string; readonly productId: string; readonly contactId: string; readonly openedAt: Date }): Promise<void> {
    return this.readings.linkTicket({ ...ticket, from: dayBefore(openedAt), until: openedAt });
  }
}

export interface ReadBeforeTicket extends ArticleReading {
  /** What it is published with; for an article that is no longer published, what it was published with last. */
  readonly title: string;
  /** Whether the customers still read it: one that is archived opens for nobody but who writes in Dojo. */
  readonly published: boolean;
}

/**
 * ADR-0170 §4: what the customer read before the ticket, for whoever reads the ticket: anybody with a role in Desk in its product (ADR-0063, ADR-0121). A role in Dojo alone never tells
 * of a ticket (§9). It answers nothing, never an error, for a ticket the caller does not read or that does not exist: neither is told from a ticket without readings.
 */
export class ListTicketReadings {
  constructor(private readonly deps: { readonly readings: Pick<ArticleReadingStore, 'ofTicket'>; readonly articles: Pick<ArticleRepository, 'findById'>; readonly versions: Pick<ArticleVersionRepository, 'listOf'> }) {}

  async execute({ actor, ticketId }: { readonly actor: ActorRef; readonly ticketId: string }): Promise<readonly ReadBeforeTicket[]> {
    if (actor.type !== 'AGENT') return [];
    const readings = latestPerArticle((await this.deps.readings.ofTicket(ticketId)).filter(({ productId }) => roleIn(actor, productId).isSome()));
    const told = await Promise.all(readings.map((reading) => titled(this.deps, reading)));
    return told.filter((reading) => reading !== undefined);
  }
}

/** A reading with what its article is called and whether it is still read; nothing for an article that no longer exists. */
async function titled(
  deps: { readonly articles: Pick<ArticleRepository, 'findById'>; readonly versions: Pick<ArticleVersionRepository, 'listOf'> },
  { articleId, place, readAt, resolved }: ArticleReading,
): Promise<ReadBeforeTicket | undefined> {
  const article = await deps.articles.findById(articleId);
  if (article.isNone()) return undefined;
  const { published, language } = article.unwrap();
  const versions = published === null ? await deps.versions.listOf(articleId) : [];
  const title = (published ?? versions.find(({ content }) => content.language === language) ?? versions[0])?.content.title; // the last one it had, for one that changed its language since
  return title === undefined ? undefined : { articleId, title, place, readAt, resolved, published: published !== null };
}

export interface ReadByContact extends ReadBeforeTicket {
  readonly productId: string;
  /** Whether the academy has it as completed by them in that product. */
  readonly completed: boolean;
}

/**
 * ADR-0170 §10, decided by the owner of the product on 2026-12-25: what a person read in the academy of a product, on their page, for anybody with a role in Desk in that product, as next to
 * a ticket. A role in Dojo alone never tells it, and the store is asked only about the products of those roles. It answers nothing, never an error, so nobody learns whether the person or a
 * reading exists. The counts and the erasure stay with who administers the product.
 */
export class ListContactReadings {
  constructor(
    private readonly deps: {
      readonly readings: Pick<ArticleReadingStore, 'latestOf'>;
      readonly progress: Pick<LearningProgressStore, 'of'>;
      readonly articles: Pick<ArticleRepository, 'findById'>;
      readonly versions: Pick<ArticleVersionRepository, 'listOf'>;
    },
  ) {}

  async execute(query: { readonly actor: ActorRef; readonly contactId: string }): Promise<readonly ReadByContact[]> {
    const { actor } = query;
    const contactId = canonicalUuid(query.contactId);
    if (actor.type !== 'AGENT' || contactId === undefined) return [];
    const told = await Promise.all(actor.memberships.map(({ productId }) => this.inProduct(contactId, productId)));
    return told.flat().sort((a, b) => b.readAt.getTime() - a.readAt.getTime());
  }

  private async inProduct(contactId: string, productId: string): Promise<readonly ReadByContact[]> {
    const readings = await this.deps.readings.latestOf(contactId, productId, READINGS_OF_CONTACT);
    if (readings.length === 0) return [];
    const [{ articles: completed }, told] = await Promise.all([this.deps.progress.of(contactId, [productId]), Promise.all(readings.map((reading) => titled(this.deps, reading)))]);
    return told.filter((reading) => reading !== undefined).map((reading) => ({ productId, ...reading, completed: completed.has(reading.articleId) }));
  }
}

/** What a product keeps of a person. */
export interface ReaderData {
  readonly productId: string;
  readonly readings: number;
  /** The articles they completed and the exams they passed, which stay after their readings are forgotten. */
  readonly completed: number;
  readonly passed: number;
  /** How many times they took an exam, as long as each is kept. */
  readonly attempts: number;
  /** Those they were issued, annulled ones too. */
  readonly certificates: number;
}

/** ADR-0170 §10: how much the academy keeps of a person, in each product the caller administers. Products that keep nothing are not named. */
export class ListReaderData {
  constructor(
    private readonly deps: {
      readonly readings: Pick<ArticleReadingStore, 'countByProduct'>;
      readonly progress: Pick<LearningProgressStore, 'countByProduct'>;
      readonly attempts: Pick<ExamAttemptStore, 'countByProduct'>;
      readonly certificates: Pick<CertificateRepository, 'countByProduct'>;
      readonly policy: KnowledgeAccessPolicy;
    },
  ) {}

  async execute({ actor, contactId }: { readonly actor: ActorRef; readonly contactId: string }): Promise<readonly ReaderData[]> {
    const administered = this.deps.policy.productsOf(actor).filter(({ access }) => access === 'ADMIN').map(({ productId }) => productId);
    if (administered.length === 0) return [];
    const [readings, progress, attempts, certificates] = await Promise.all([
      this.deps.readings.countByProduct(contactId, administered),
      this.deps.progress.countByProduct(contactId, administered),
      this.deps.attempts.countByProduct(contactId, administered),
      this.deps.certificates.countByProduct(contactId, administered),
    ]);
    return administered
      .map((productId) => ({
        productId,
        readings: readings.get(productId) ?? 0,
        ...(progress.get(productId) ?? { completed: 0, passed: 0 }),
        attempts: attempts.get(productId) ?? 0,
        certificates: certificates.get(productId) ?? 0,
      }))
      .filter((kept) => kept.readings + kept.completed + kept.passed + kept.attempts + kept.certificates > 0);
  }
}

export const READER_ERASED = 'knowledge.reader-erased';

/** ADR-0170 §10: who administers the product erases everything its academy keeps of a person. The trail says who asked, and of whom by id; with nothing to erase there is nothing to tell. */
export class EraseReader {
  constructor(
    private readonly deps: {
      readonly readings: Pick<ArticleReadingStore, 'erase'>;
      readonly progress: Pick<LearningProgressStore, 'erase'>;
      readonly attempts: Pick<ExamAttemptStore, 'erase'>;
      readonly certificates: Pick<CertificateRepository, 'erase'>;
      /** Whether the product exists in the organization: a role naming a product is not proof of it. */
      readonly products: KnowledgeProductDirectory;
      readonly policy: KnowledgeAccessPolicy;
      readonly events: EventRecorder;
      readonly unitOfWork: UnitOfWork;
      readonly contexts: DomainContextFactory;
    },
  ) {}

  async execute(command: { readonly actor: ActorRef; readonly productId: string; readonly contactId: string; readonly correlationId?: string | undefined }): Promise<Result<void, ArticleNotAllowedError>> {
    const { actor, correlationId } = command;
    const productId = canonicalUuid(command.productId) ?? command.productId;
    if (!this.deps.policy.allows(actor, productId, 'ADMIN') || (await this.deps.products.findMany([productId])).length === 0) return Err(new ArticleNotAllowedError());
    const contactId = canonicalUuid(command.contactId);
    if (contactId === undefined) return Ok(undefined);
    const ctx = this.deps.contexts.create({ actor, correlationId });
    return this.deps.unitOfWork.run(async () => {
      const readings = await this.deps.readings.erase(contactId, productId);
      const attempts = await this.deps.attempts.erase(contactId, productId);
      const certificates = await this.deps.certificates.erase(contactId, productId);
      const progress = await this.deps.progress.erase(contactId, productId);
      if (readings + attempts + certificates > 0 || progress) await this.deps.events.record([eventOf(READER_ERASED, { type: 'ArticleReader', id: contactId, productId }, { productId, contactId }, ctx)]);
      return Ok(undefined);
    });
  }
}
