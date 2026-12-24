import { AggregateRoot } from '../../shared/kernel/aggregate-root.js';
import type { DomainContext } from '../../shared/kernel/domain-context.js';
import { eventOf } from '../../shared/kernel/event-factory.js';

export const KNOWLEDGE_SETTINGS_CHANGED = 'knowledge.settings-changed';

export interface KnowledgeSettingsSnapshot {
  readonly productId: string;
  readonly version: number;
  /** ADR-0170 §4, «Sugerir artículos en el widget». */
  readonly suggestsArticles: boolean;
  /** `null` while nobody changed them. */
  readonly updatedAt: Date | null;
  readonly updatedBy: string | null;
}

/** What each product decides of its academy (ADR-0170 §4). One per product, with its id; a product that never changed them keeps none, and has everything off. */
export class KnowledgeSettings extends AggregateRoot<string> {
  private constructor(private state: KnowledgeSettingsSnapshot) {
    super(state.productId, state.version);
  }

  static initial(productId: string): KnowledgeSettings {
    return new KnowledgeSettings({ productId, version: 0, suggestsArticles: false, updatedAt: null, updatedBy: null });
  }

  static fromSnapshot(snapshot: KnowledgeSettingsSnapshot): KnowledgeSettings {
    return new KnowledgeSettings({ ...snapshot });
  }

  get suggestsArticles(): boolean {
    return this.state.suggestsArticles;
  }

  suggestArticles(on: boolean, ctx: DomainContext): void {
    if (on === this.state.suggestsArticles) return;
    this.state = { ...this.state, suggestsArticles: on, updatedAt: ctx.now, updatedBy: ctx.actor.type === 'AGENT' ? ctx.actor.agentId : null };
    this.record(eventOf(KNOWLEDGE_SETTINGS_CHANGED, { type: 'KnowledgeSettings', id: this.id, productId: this.id }, { productId: this.id, suggestsArticles: on }, ctx));
  }

  toSnapshot(): KnowledgeSettingsSnapshot {
    return { ...this.state };
  }
}
