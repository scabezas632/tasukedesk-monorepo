import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { characterCount } from '../../shared/kernel/text.js';
import { InvalidKnowledgeSettingsError } from './article.errors.js';

export const KNOWLEDGE_SETTINGS_CHANGED = 'knowledge.settings-changed';

/** A bound ADR-0170 does not fix: the name is the title of a page. */
export const MAX_ACADEMY_NAME = 80;

/** What a product decides of its academy. */
export interface KnowledgeSettingsValues {
  /** ADR-0170 §4, «Sugerir artículos en el widget». */
  readonly suggestsArticles: boolean;
  /** ADR-0170 §8, «Nombre de la academia»: what the customers see over it; `null` while it has none of its own. */
  readonly academyName: string | null;
}

export interface KnowledgeSettingsSnapshot extends KnowledgeSettingsValues {
  readonly productId: string;
  readonly version: number;
  /** `null` while nobody changed them. */
  readonly updatedAt: Date | null;
  readonly updatedBy: string | null;
}

/** One line, trimmed and in one Unicode form (NFC). Left blank, the academy has no name of its own. */
function parseName(raw: string | null): Result<string | null, InvalidKnowledgeSettingsError> {
  const name = raw?.trim().normalize('NFC') ?? '';
  if (name === '') return Ok(null);
  if (/[\r\n]/.test(name)) return Err(new InvalidKnowledgeSettingsError('academyName', 'INVALID'));
  return characterCount(name) > MAX_ACADEMY_NAME ? Err(new InvalidKnowledgeSettingsError('academyName', 'TOO_LONG')) : Ok(name);
}

/** What each product decides of its academy (ADR-0170 §4, §8). One per product, with its id; a product that never changed them keeps none, and has everything off. */
export class KnowledgeSettings extends AggregateRoot<string> {
  private constructor(private state: KnowledgeSettingsSnapshot) {
    super(state.productId, state.version);
  }

  static initial(productId: string): KnowledgeSettings {
    return new KnowledgeSettings({ productId, version: 0, suggestsArticles: false, academyName: null, updatedAt: null, updatedBy: null });
  }

  static fromSnapshot(snapshot: KnowledgeSettingsSnapshot): KnowledgeSettings {
    return new KnowledgeSettings({ ...snapshot });
  }

  get values(): KnowledgeSettingsValues {
    const { suggestsArticles, academyName } = this.state;
    return { suggestsArticles, academyName };
  }

  /** Replaces them all. Records nothing when they are as they were; the event says which changed, and never the name. */
  change({ suggestsArticles, academyName }: KnowledgeSettingsValues, ctx: DomainContext): Result<void, InvalidKnowledgeSettingsError> {
    const name = parseName(academyName);
    if (name.isErr()) return Err(name.unwrapErr());
    const values: KnowledgeSettingsValues = { suggestsArticles, academyName: name.unwrap() };
    const keys = (['suggestsArticles', 'academyName'] as const).filter((key) => values[key] !== this.state[key]);
    if (keys.length === 0) return Ok(undefined);
    this.state = { ...this.state, ...values, updatedAt: ctx.now, updatedBy: ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null };
    this.record(eventOf(KNOWLEDGE_SETTINGS_CHANGED, { type: 'KnowledgeSettings', id: this.id, productId: this.id }, { productId: this.id, keys, suggestsArticles }, ctx));
    return Ok(undefined);
  }

  toSnapshot(): KnowledgeSettingsSnapshot {
    return { ...this.state };
  }
}
