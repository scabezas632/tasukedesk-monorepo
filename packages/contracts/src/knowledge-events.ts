import { z } from 'zod';
import { articleLanguageSchema } from './knowledge.js';

const id = z.uuid();
/** The facts every article event carries: which article, of which product. */
const articleFacts = z.strictObject({ articleId: id, productId: id });

/** And every event of one language of an article (ADR-0172 §4): which one, never what it says. */
const translationFacts = z.strictObject({ articleId: id, productId: id, language: articleLanguageSchema });

/** And every event of a course (ADR-0170 §5). Which articles are in it is not said: whoever needs them reads the course as it is now. */
const courseFacts = z.strictObject({ courseId: id, productId: id });

/** And every event of a path (ADR-0177 §3). Which courses are in it is not said either. */
const learningPathFacts = z.strictObject({ learningPathId: id, productId: id });

/** What an exam or a certificate is of: an article or a course, said by the one id it has. */
const subject = { articleId: id.optional(), courseId: id.optional() };
const namesOne = ({ articleId, courseId }: { articleId?: string | undefined; courseId?: string | undefined }): boolean => (articleId === undefined) !== (courseId === undefined);

/** And every event of a certificate (ADR-0170 §7): whose it is, by id. Neither the name it shows, nor why it was annulled, nor the address of its page is said. */
const certificateFacts = z
  .strictObject({ certificateId: id, productId: id, contactId: id, ...subject, learningPathId: id.optional() })
  .refine(({ articleId, courseId, learningPathId }) => [articleId, courseId, learningPathId].filter((one) => one !== undefined).length === 1);

/**
 * Payload contract of the knowledge events (outbox, ADR-0021, ADR-0170 §10). Ids and facts only: never the title, the summary nor the text of an article, nor the title of a course, which a
 * strict object refuses. Who changed it is the envelope's actor.
 */
export const knowledgeEventSchemas = {
  'knowledge.article-created': articleFacts,
  /** A new draft was saved, or the topics changed because one was deleted (ADR-0115 §2). */
  'knowledge.article-updated': articleFacts,
  'knowledge.article-draft-discarded': articleFacts,
  /** `number`: which published version of the article it is, from 1. */
  'knowledge.article-published': z.strictObject({ articleId: id, productId: id, number: z.int().min(1) }),
  'knowledge.article-archived': articleFacts,
  'knowledge.article-restored': articleFacts,
  /** ADR-0170 §3: somebody said it is still valid; the day of its next review. */
  'knowledge.article-renewed': z.strictObject({ articleId: id, productId: id, reviewOn: z.iso.date() }),
  /** An editor named the person in charge or the day of its review; no day while it is not published. */
  'knowledge.article-review-changed': z.strictObject({ articleId: id, productId: id, ownerId: id, reviewOn: z.iso.date().nullable() }),
  /** ADR-0172 §4: a draft of the article in another language was saved. */
  'knowledge.article-translation-updated': translationFacts,
  'knowledge.article-translation-draft-discarded': translationFacts,
  /** `number`: which publication of the article it is; those of every language are counted together. */
  'knowledge.article-translation-published': z.strictObject({ articleId: id, productId: id, language: articleLanguageSchema, number: z.int().min(1) }),
  /** Somebody said that it is still up to date, though the original was published again. */
  'knowledge.article-translation-confirmed': translationFacts,
  /** The customers no longer read it in that language, and read the original. */
  'knowledge.article-translation-withdrawn': translationFacts,
  /**
   * ADR-0170 §4, §7, §8, §10: which settings of the academy changed, by name (neither the name of the academy, its address nor a text of its certificates travels), whether the widget of the product offers articles before a
   * ticket now, whether its certificates may be public, and whether a company sees the progress of its people (absent in an event of before it could, which reads as off).
   */
  'knowledge.settings-changed': z.strictObject({
    productId: id,
    keys: z.array(z.enum(['suggestsArticles', 'academyName', 'academyUrl', 'sharesCertificates', 'showsCompanyProgress', 'certificate'])).min(1),
    suggestsArticles: z.boolean(),
    sharesCertificates: z.boolean(),
    showsCompanyProgress: z.boolean().optional(),
  }),
  /**
   * ADR-0176 §1: which settings of a portal of the academy changed, by name (its address, its names and its texts do not travel), and whether it is on now. Of a product or of a group, said by the
   * one id it has.
   */
  'knowledge.academy-portal-changed': z
    .strictObject({
      productId: id.optional(),
      groupId: id.optional(),
      keys: z.array(z.enum(['on', 'name', 'domain', 'accountName', 'signInUrl', 'language', 'welcome', 'links', 'headerColor'])).min(1),
      on: z.boolean(),
    })
    .refine(({ productId, groupId }) => (productId === undefined) !== (groupId === undefined)),
  'knowledge.course-created': courseFacts,
  /** Its title, its description, its articles or their order. The customers of a published one see it at once. */
  'knowledge.course-updated': courseFacts,
  'knowledge.course-published': courseFacts,
  'knowledge.course-archived': courseFacts,
  'knowledge.course-restored': courseFacts,
  'knowledge.learning-path-created': learningPathFacts,
  /** Its title, its description, its courses or their order. */
  'knowledge.learning-path-updated': learningPathFacts,
  'knowledge.learning-path-published': learningPathFacts,
  'knowledge.learning-path-archived': learningPathFacts,
  'knowledge.learning-path-restored': learningPathFacts,
  /**
   * ADR-0170 §6: the exam of an article or of a course changed. Whether the customers are asked for it now, and which exam it is (`number`); never what it asks nor what is right.
   */
  'knowledge.exam-changed': z.strictObject({ ...subject, productId: id, enabled: z.boolean(), number: z.int().min(1) }).refine(namesOne),
  /** ADR-0170 §7: a person opened a certificate they had earned, and it was issued. */
  'knowledge.certificate-issued': certificateFacts,
  /** It was issued again with the name the product sends now. */
  'knowledge.certificate-reissued': certificateFacts,
  /** An editor annulled it, for good. */
  'knowledge.certificate-annulled': certificateFacts,
  /** Its person made it public, or private again. */
  'knowledge.certificate-shared': certificateFacts,
  'knowledge.certificate-unshared': certificateFacts,
  /** ADR-0170 §10: everything the academy of the product kept of a person was erased. That somebody read or completed an article is no event: this trail is erased for nobody. */
  'knowledge.reader-erased': z.strictObject({ productId: id, contactId: id }),
} as const;

export type KnowledgeEventType = keyof typeof knowledgeEventSchemas;
