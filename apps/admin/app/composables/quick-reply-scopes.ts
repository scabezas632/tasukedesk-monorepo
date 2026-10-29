import type { AgentMe } from '@tasuke/sdk';
import type { LocationQueryRaw } from 'vue-router';
import { administersProduct } from '../utils/navigation';

/**
 * The scopes of «Respuestas rápidas» (ADR-0080 §2, §9): one page with a filter, Producto / Equipo / Mías. The product's replies are its PRODUCT_ADMIN's to manage; any member
 * keeps those of their teams and their own. The scope travels in the address (`?scope=`), so a link opens on it.
 */
export const QUICK_REPLY_SCOPES = ['product', 'team', 'mine'] as const;
export type QuickReplyScope = (typeof QUICK_REPLY_SCOPES)[number];

/** The scopes this agent may manage in this product, in order. The page is every member's; the API stays the authority on what each scope may do. */
export const quickReplyScopes = (me: AgentMe | undefined, productId: string | undefined): QuickReplyScope[] =>
  me !== undefined && administersProduct(me, productId) ? [...QUICK_REPLY_SCOPES] : ['team', 'mine'];

/** The scope the address asks for when the agent may have it, else the first they may. */
export function scopeOf(query: Readonly<Record<string, unknown>>, available: readonly QuickReplyScope[]): QuickReplyScope {
  const raw: unknown = query.scope;
  const asked: unknown = Array.isArray(raw) ? (raw as readonly unknown[])[0] : raw;
  return available.find((scope) => scope === asked) ?? available[0] ?? 'team';
}

/** The address of the page on a scope, keeping the other parameters of the address (`?product=` of a link from Slack, for instance). */
export const quickRepliesAddress = (scope: QuickReplyScope, query: LocationQueryRaw = {}): { path: string; query: LocationQueryRaw } => ({
  path: '/product/quick-replies',
  query: { ...query, scope },
});
