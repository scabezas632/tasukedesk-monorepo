import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { CertificateAnnulledError, CertificateNameMissingError, InvalidAnnulmentError } from './certificate.errors.js';
import type { CertificateSignature } from './certificate-design.js';
import { personNameOf } from './person-name.js';
import { parseLine } from './text-line.js';

/** What a certificate is of (ADR-0170 §7): an article whose exam they passed, a course they finished, or a path of courses they finished (ADR-0177 §3). */
export type CertificateKind = 'ARTICLE' | 'COURSE' | 'PATH';

/** The field of an event that names what it is of. */
const SUBJECT_FIELDS = { ARTICLE: 'articleId', COURSE: 'courseId', PATH: 'learningPathId' } as const satisfies Record<CertificateKind, string>;

/** A bound ADR-0170 does not fix. */
export const MAX_ANNULMENT_REASON = 300;

export const CERTIFICATE_ISSUED = 'knowledge.certificate-issued';
export const CERTIFICATE_REISSUED = 'knowledge.certificate-reissued';
export const CERTIFICATE_ANNULLED = 'knowledge.certificate-annulled';
export const CERTIFICATE_SHARED = 'knowledge.certificate-shared';
export const CERTIFICATE_UNSHARED = 'knowledge.certificate-unshared';

/** What it says, as everything was called the day it was issued. Never the address of the person nor how many they had right. */
export interface CertificateFacts {
  readonly productId: string;
  readonly contactId: string;
  readonly kind: CertificateKind;
  /** The article, the course or the path. */
  readonly subjectId: string;
  /** That of the person, as the product sends it. PERSONAL DATA: never in an event, a log or the audit trail. */
  readonly name: string;
  /** That of the article, the course or the path. */
  readonly title: string;
  readonly academyName: string;
  /** Who signed it, as the product had it that day, whatever it decides later; `null` for one issued without. */
  readonly signature: CertificateSignature | null;
  /** Which exam they passed: the version it names. `null` for a course without one and for a path, which has none: then they completed it, they did not pass it. */
  readonly examNumber: number | null;
  /** When they passed it, or finished the course. */
  readonly earnedAt: Date;
  /** The day that was where the product is, in ISO form: it keeps the day it was given, wherever the product moves to. */
  readonly earnedOn: string;
}

export interface CertificateAnnulment {
  readonly at: Date;
  /** The editor who did it. */
  readonly by: string | null;
  /** For the team only. PERSONAL DATA: whatever a person typed. */
  readonly reason: string;
}

/** ADR-0170 §7, «Es público»: the key only its person has. The other one is the product's, and its page asks for both. */
export interface CertificateLink {
  /** What the address of its page ends in. Whoever has it reads the certificate: never in an event, a log or the audit trail. */
  readonly code: string;
  readonly shared: boolean;
}

export interface CertificateSnapshot extends CertificateFacts {
  id: string;
  version: number;
  /** The last time: correcting the name issues it again. */
  issuedAt: Date;
  annulment: CertificateAnnulment | null;
  /** `null` until its person makes it public for the first time. */
  link: CertificateLink | null;
}

/**
 * ADR-0170 §7: that the account of a person passed the exam of an article, or finished a course or a path. It proves that of the account, not of who was at the screen. Each person has at most one of each
 * thing, and it stays as it was issued whatever becomes of that thing. Annulling it is for good.
 */
export class Certificate extends AggregateRoot<string> {
  private constructor(private state: CertificateSnapshot) {
    super(state.id, state.version);
  }

  static issue(facts: CertificateFacts, ctx: DomainContext): Result<Certificate, CertificateNameMissingError> {
    const name = personNameOf(facts.name);
    if (name === undefined) return Err(new CertificateNameMissingError());
    const certificate = new Certificate({ ...facts, name, id: ctx.nextId(), version: 0, issuedAt: ctx.now, annulment: null, link: null });
    certificate.emit(CERTIFICATE_ISSUED, ctx);
    return Ok(certificate);
  }

  static fromSnapshot(snapshot: CertificateSnapshot): Certificate {
    return new Certificate({ ...snapshot });
  }

  get productId(): string {
    return this.state.productId;
  }

  /** Issues it again with the name corrected, and nothing else. Changes nothing, and records nothing, when it is the one it has. */
  correctName(raw: string, ctx: DomainContext): Result<void, CertificateNameMissingError | CertificateAnnulledError> {
    if (this.state.annulment !== null) return Err(new CertificateAnnulledError());
    const name = personNameOf(raw);
    if (name === undefined) return Err(new CertificateNameMissingError());
    if (name === this.state.name) return Ok(undefined);
    this.state = { ...this.state, name, issuedAt: ctx.now };
    this.emit(CERTIFICATE_REISSUED, ctx);
    return Ok(undefined);
  }

  annul(raw: string, ctx: DomainContext): Result<void, InvalidAnnulmentError | CertificateAnnulledError> {
    if (this.state.annulment !== null) return Err(new CertificateAnnulledError());
    const reason = parseLine(raw, MAX_ANNULMENT_REASON);
    if (reason.isErr()) return Err(new InvalidAnnulmentError(reason.unwrapErr()));
    if (reason.unwrap() === '') return Err(new InvalidAnnulmentError('REQUIRED'));
    this.state = { ...this.state, annulment: { at: ctx.now, by: ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null, reason: reason.unwrap() } };
    this.emit(CERTIFICATE_ANNULLED, ctx);
    return Ok(undefined);
  }

  /** Its person makes it public. `draw` gives the code of its link the first time only: a link they already gave is the one that answers again. */
  share(draw: () => string, ctx: DomainContext): Result<void, CertificateAnnulledError> {
    const { annulment, link } = this.state;
    if (annulment !== null) return Err(new CertificateAnnulledError());
    if (link?.shared === true) return Ok(undefined);
    this.state = { ...this.state, link: { code: link?.code ?? draw(), shared: true } };
    this.emit(CERTIFICATE_SHARED, ctx);
    return Ok(undefined);
  }

  /** And private again, which nothing takes from them: neither that it was annulled nor what the product decides. */
  unshare(ctx: DomainContext): Result<void, never> {
    const { link } = this.state;
    if (link?.shared !== true) return Ok(undefined);
    this.state = { ...this.state, link: { ...link, shared: false } };
    this.emit(CERTIFICATE_UNSHARED, ctx);
    return Ok(undefined);
  }

  toSnapshot(): CertificateSnapshot {
    return { ...this.state, version: this.version };
  }

  private emit(type: string, ctx: DomainContext): void {
    const { kind, subjectId, productId, contactId } = this.state;
    const subject = { [SUBJECT_FIELDS[kind]]: subjectId };
    this.record(eventOf(type, { type: 'Certificate', id: this.id, productId }, { certificateId: this.id, productId, contactId, ...subject }, ctx));
  }
}
