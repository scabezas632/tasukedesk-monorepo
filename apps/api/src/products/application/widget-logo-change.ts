import type { AppLogger } from '../../shared/application/app-logger.js';
import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import type { TenantId } from '../../shared/kernel/tenant-id.js';
import type { WidgetAppearanceOptions, WidgetLogoRef, WidgetPalette } from '../../shared/kernel/widget-appearance.js';
import type { WidgetLogoNormalizer, WidgetLogoRefusal, WidgetLogoStore } from './ports/widget-logos.js';

/**
 * A body of the options PUT with the stored logos instead of its own (ADR-0107 §21): logos change only through their upload and removal. Anything that is not an
 * object is handed on as it came, for the parser to refuse.
 */
export function keepingLogos(body: unknown, current: WidgetAppearanceOptions): unknown {
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return body;
  const rest: Record<string, unknown> = { ...(body as Record<string, unknown>) };
  delete rest['logo'];
  return current.logo === undefined ? rest : { ...rest, logo: { ...current.logo } };
}

/** The options with the logo of one theme set to `ref`, or removed (`null`: that theme inherits again); an empty logo group is dropped. */
export function withLogo(options: WidgetAppearanceOptions, theme: WidgetPalette, ref: WidgetLogoRef | null): WidgetAppearanceOptions {
  const { logo, ...rest } = options;
  const next: { -readonly [P in WidgetPalette]?: WidgetLogoRef } = { ...logo };
  if (ref === null) delete next[theme];
  else next[theme] = ref;
  return Object.keys(next).length === 0 ? rest : { ...rest, logo: next };
}

export interface WidgetLogoChangeDeps {
  readonly normalizer: WidgetLogoNormalizer;
  readonly store: WidgetLogoStore;
  readonly logger: AppLogger;
}

/** What a level's save answers to a logo change: its view, and the options it replaced. */
export interface SavedWidgetLogo<V> {
  readonly view: V;
  readonly previous: WidgetAppearanceOptions;
  /** Every logo the level still names after the save, in any of its fields: the replaced file is deleted only when it is not one of them (ADR-0163, migration). */
  readonly named: readonly WidgetLogoRef[];
}

export interface WidgetLogoChange {
  readonly tenantId: TenantId;
  readonly theme: WidgetPalette;
  /** The uploaded bytes, or `null` to remove that theme's logo. */
  readonly bytes: Uint8Array | null;
}

/**
 * ADR-0107 §21, the one flow of a logo change at either level: the upload is checked and re-encoded, its bytes are stored under a new reference, and the level is
 * saved through its own configure use case with that reference (policy, revision bump, event and audit as any save). Orphans are deleted right after the outcome
 * is known, never left for a sweep: the new bytes when the save failed or threw, the replaced ones once it committed, unless another field of the
 * same level still names them (a reference names the bytes of one upload only, so no other level or product can). A failed delete is logged and never fails the change; the bytes stay unreachable, since only a current reference is
 * served.
 */
export async function changeWidgetLogo<V, E>(
  deps: WidgetLogoChangeDeps,
  change: WidgetLogoChange,
  save: (ref: WidgetLogoRef | null) => Promise<Result<SavedWidgetLogo<V>, E>>,
): Promise<Result<V, E | WidgetLogoRefusal>> {
  let ref: WidgetLogoRef | null = null;
  if (change.bytes !== null) {
    const normalized = await deps.normalizer.normalize(change.bytes);
    if (normalized.isErr()) return Err(normalized.unwrapErr());
    ref = await deps.store.put(change.tenantId, normalized.unwrap());
  }
  let saved: Result<SavedWidgetLogo<V>, E>;
  try {
    saved = await save(ref);
  } catch (error) {
    if (ref !== null) await discard(deps, change.tenantId, ref); // a save that threw committed nothing; its error is rethrown as it came
    throw error;
  }
  if (saved.isErr()) {
    if (ref !== null) await discard(deps, change.tenantId, ref);
    return Err(saved.unwrapErr());
  }
  const replaced = saved.unwrap().previous.logo?.[change.theme];
  if (replaced !== undefined && !saved.unwrap().named.includes(replaced)) await discard(deps, change.tenantId, replaced);
  return Ok(saved.unwrap().view);
}

async function discard(deps: WidgetLogoChangeDeps, tenantId: TenantId, ref: WidgetLogoRef): Promise<void> {
  try {
    await deps.store.delete(tenantId, ref);
  } catch {
    deps.logger.warn('widget_logo_delete_failed'); // the reference is never served again; nothing about the file in the line
  }
}
