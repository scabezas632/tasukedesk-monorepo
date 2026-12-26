import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { PublicPageHeader } from '../../shared/kernel/public-page-options.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { parseAcademyUrl } from './academy-page.js';
import { InvalidKnowledgeSettingsError } from './article.errors.js';
import { parseCertificateSettings, resolveCertificate } from './certificate-design.js';
import type { CertificateSettings } from './certificate-design.js';
import { parseLine } from './text-line.js';

export const KNOWLEDGE_SETTINGS_CHANGED = 'knowledge.settings-changed';

/** A bound ADR-0170 does not fix: the name is the title of a page. */
export const MAX_ACADEMY_NAME = 80;

/** What a product decides of its academy. */
export interface KnowledgeSettingsValues {
  /** ADR-0170 §4, «Sugerir artículos en el widget». */
  readonly suggestsArticles: boolean;
  /** ADR-0170 §8, «Nombre de la academia»: what the customers see over it; `null` while it has none of its own. */
  readonly academyName: string | null;
  /** ADR-0170 §8: the page of the product where its academy is, which a link in a reply opens; `null` while nobody said it. */
  readonly academyUrl: string | null;
  /** ADR-0170 §7, «Certificados con enlace público»: whether a person may make theirs public. Off, no page of one answers, not even of those they had made public. */
  readonly sharesCertificates: boolean;
  /** ADR-0170 §10, «Las empresas ven el avance de su gente»: whether who follows the training of a company sees what its people completed and passed. */
  readonly showsCompanyProgress: boolean;
}

/** Those that change; the others stay as they are. */
export type KnowledgeSettingsChanges = { readonly [Setting in keyof KnowledgeSettingsValues]?: KnowledgeSettingsValues[Setting] | undefined } & {
  /** The design of the certificates, which is replaced whole. */
  readonly certificate?: CertificateSettings | undefined;
};

export interface KnowledgeSettingsSnapshot extends KnowledgeSettingsValues {
  readonly productId: string;
  readonly version: number;
  /** ADR-0170 §7: `null` while nobody customised the certificates. */
  readonly certificate: CertificateSettings | null;
  /** `null` while nobody changed them. */
  readonly updatedAt: Date | null;
  readonly updatedBy: string | null;
}

/** Left blank, the academy has no name of its own. */
function parseName(raw: string | null): Result<string | null, InvalidKnowledgeSettingsError> {
  const name = parseLine(raw ?? '', MAX_ACADEMY_NAME);
  return name.isErr() ? Err(new InvalidKnowledgeSettingsError('academyName', name.unwrapErr())) : Ok(name.unwrap() === '' ? null : name.unwrap());
}

/** What each product decides of its academy (ADR-0170 §4, §7, §8, §10). One per product, with its id; a product that never changed them keeps none, and has everything off. */
export class KnowledgeSettings extends AggregateRoot<string> {
  private constructor(private state: KnowledgeSettingsSnapshot) {
    super(state.productId, state.version);
  }

  static initial(productId: string): KnowledgeSettings {
    return new KnowledgeSettings({ productId, version: 0, suggestsArticles: false, academyName: null, academyUrl: null, sharesCertificates: false, showsCompanyProgress: false, certificate: null, updatedAt: null, updatedBy: null });
  }

  static fromSnapshot(snapshot: KnowledgeSettingsSnapshot): KnowledgeSettings {
    return new KnowledgeSettings({ ...snapshot });
  }

  get values(): KnowledgeSettingsValues {
    const { suggestsArticles, academyName, academyUrl, sharesCertificates, showsCompanyProgress } = this.state;
    return { suggestsArticles, academyName, academyUrl, sharesCertificates, showsCompanyProgress };
  }

  get certificate(): CertificateSettings | null {
    return this.state.certificate;
  }

  /**
   * Records nothing when they are as they were; the event says which changed, and never the name, the address nor a text of the certificates. A design that is already in force is not a change:
   * `publicHeader`, the header of the public pages, is what the certificates of who never customised them have.
   */
  change(changes: KnowledgeSettingsChanges, ctx: DomainContext, publicHeader: PublicPageHeader = PublicPageHeader.BAND): Result<void, InvalidKnowledgeSettingsError> {
    const { suggestsArticles = this.state.suggestsArticles, sharesCertificates = this.state.sharesCertificates, showsCompanyProgress = this.state.showsCompanyProgress } = changes;
    const { academyName = this.state.academyName, academyUrl = this.state.academyUrl } = changes;
    const [name, url] = [parseName(academyName), parseAcademyUrl(academyUrl)];
    if (name.isErr()) return Err(name.unwrapErr());
    if (url.isErr()) return Err(url.unwrapErr());
    const values: KnowledgeSettingsValues = { suggestsArticles, academyName: name.unwrap(), academyUrl: url.unwrap(), sharesCertificates, showsCompanyProgress };
    let { certificate } = this.state;
    if (changes.certificate !== undefined) {
      const parsed = parseCertificateSettings(changes.certificate);
      if (parsed.isErr()) return Err(parsed.unwrapErr());
      const inForce = (kept: CertificateSettings | null): string => JSON.stringify(resolveCertificate(kept, publicHeader));
      if (inForce(parsed.unwrap()) !== inForce(certificate)) certificate = parsed.unwrap();
    }
    const keys = [
      ...(['suggestsArticles', 'academyName', 'academyUrl', 'sharesCertificates', 'showsCompanyProgress'] as const).filter((key) => values[key] !== this.state[key]),
      ...(certificate === this.state.certificate ? [] : (['certificate'] as const)),
    ];
    if (keys.length === 0) return Ok(undefined);
    this.state = { ...this.state, ...values, certificate, updatedAt: ctx.now, updatedBy: ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null };
    this.record(eventOf(KNOWLEDGE_SETTINGS_CHANGED, { type: 'KnowledgeSettings', id: this.id, productId: this.id }, { productId: this.id, keys, suggestsArticles, sharesCertificates, showsCompanyProgress }, ctx));
    return Ok(undefined);
  }

  toSnapshot(): KnowledgeSettingsSnapshot {
    return { ...this.state };
  }
}
