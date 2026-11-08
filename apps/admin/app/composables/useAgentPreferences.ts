import { computed, nextTick, shallowRef, watch } from 'vue';
import type { ComputedRef } from 'vue';
import type { AgentMe, AgentPreferences } from '@tasuke/sdk';
import { setDisplayTimeZone } from '../utils/format';
import { browserLocaleOf, isMigrated, localPreferences, markMigrated, migrationOf, readStoredDensity, storeInboxCopy } from '../utils/agent-preferences';
import { readStoredLayout, storeLayout } from '../utils/inbox-layout';
import { applyChange, mergeChanges, preferenceWrites } from '../utils/preference-writes';
import type { PreferenceChange, PreferenceWrites } from '../utils/preference-writes';
import { readStoredThemePreference, storeThemePreference } from '../utils/theme-preference';
import { useThemePreference } from './useThemePreference';

type PanelLocale = 'es' | 'en';
const isPanelLocale = (value: unknown): value is PanelLocale => value === 'es' || value === 'en';

/**
 * The writes of the agent signed in now; another agent in this window starts their own. The panel has no SSR, so a module can hold them (as the theme does).
 * `sentEarlyChange` is what was sent for the changes made before the preferences loaded, so that the one-time move does not send it again.
 */
const held = shallowRef<{ readonly agentId: string; readonly writes: PreferenceWrites; readonly sentEarlyChange: PreferenceChange | undefined } | undefined>();

/** How a `save` made before `GET /v1/me` answered learns what became of it. */
interface Settler {
  readonly resolve: (value: AgentPreferences) => void;
  readonly reject: (error: unknown) => void;
}

/**
 * The changes made before `GET /v1/me` answered (the rail's theme or language, the inbox's layout), merged into one, and the `save`s waiting for them: shown at once on this
 * browser's copy, and sent as one change once the preferences load. Each of those `save`s settles as that send does, or is refused when no send can follow: the read failed,
 * it answered without preferences, or the preferences were let go (sign-out, another agent in this window). A refusal puts this browser's copy back as `before` holds it:
 * the copy as it was before the first of those changes.
 */
interface PendingEarly {
  readonly change: PreferenceChange;
  readonly settlers: readonly Settler[];
  readonly before: AgentPreferences;
}
let pendingEarly: PendingEarly | undefined;
/** This browser's copy with the early changes applied; nothing while there are none (the copy is read as it is). */
const local = shallowRef<AgentPreferences | undefined>();

/** Why a change could not reach the API: the agent's preferences never loaded, or were let go first. */
const notLoaded = (): Error => new Error('preferences not loaded');

/**
 * Puts this browser's stored copy back as it was before refused early changes, for each value they touched that it still holds as they left it: a value stored since by
 * something else (another tab of the panel) stays. The theme goes back through its own preference, which applies it too.
 */
function putBackBrowserCopy({ change, before }: PendingEarly): void {
  const stored = { theme: readStoredThemePreference(), inboxLayout: readStoredLayout(), inboxDensity: readStoredDensity() };
  const holdsEarly = (key: keyof typeof stored): boolean => change[key] !== undefined && stored[key] === change[key];
  if (holdsEarly('theme')) useThemePreference().choose(before.theme);
  if (!holdsEarly('inboxLayout') && !holdsEarly('inboxDensity')) return;
  storeInboxCopy({
    inboxLayout: holdsEarly('inboxLayout') ? before.inboxLayout : (stored.inboxLayout ?? before.inboxLayout),
    inboxDensity: holdsEarly('inboxDensity') ? before.inboxDensity : (stored.inboxDensity ?? before.inboxDensity),
  });
}

/** Refuses the `save`s waiting for the preferences, which no send will settle now, and puts this browser's copy back as it was before their changes. */
function refuseEarly(): void {
  const refused = pendingEarly;
  pendingEarly = undefined;
  local.value = undefined;
  if (refused === undefined) return;
  putBackBrowserCopy(refused);
  refused.settlers.forEach((settler) => settler.reject(notLoaded()));
}

/** Lets go of the agent's preferences (sign-out, another agent in this window): the next read of `GET /v1/me` starts them again, and the early changes are refused. */
export function forgetAgentPreferences(): void {
  held.value = undefined;
  refuseEarly();
}

/** Starts the writes of the agent signed in, once their preferences are known, and sends the early changes with them. */
function holdWritesOf(signedIn: AgentMe | undefined): void {
  if (signedIn?.preferences === undefined || held.value?.agentId === signedIn.id) return;
  const writes = preferenceWrites({ initial: signedIn.preferences, send: (change) => useApi()<AgentPreferences>('/api/me/preferences', { method: 'PATCH', body: change }) }); // the BFF's `$fetch`, read when it sends
  const early = pendingEarly;
  pendingEarly = undefined;
  held.value = { agentId: signedIn.id, writes, sentEarlyChange: early?.change };
  local.value = undefined;
  if (early === undefined) return;
  writes.write(early.change).then(
    (value) => early.settlers.forEach((settler) => settler.resolve(value)),
    (error: unknown) => early.settlers.forEach((settler) => settler.reject(error)),
  );
}

/** Whether `GET /v1/me` answered (or failed) without bringing preferences: no early change can be sent then. */
const answeredWithout = (signedIn: AgentMe | undefined, status: string | undefined): boolean =>
  signedIn?.preferences === undefined && (status === 'success' || status === 'error');

/**
 * ADR-0102 §5: the agent's preferences, one source for the whole panel: the profile page, the rail's language and theme, the inbox. Until `GET /v1/me` answers they are
 * this browser's copy; then the API's, which win. `save` changes them at once and through `PATCH /v1/me/preferences`; a refusal puts its values back and is rethrown.
 * A change saved before the API answered shows at once too and is sent once it does; it is refused when the API answers without preferences, fails, or they are let go.
 */
export function useAgentPreferences(): { readonly preferences: ComputedRef<AgentPreferences>; readonly save: (change: PreferenceChange) => Promise<AgentPreferences>; readonly writes: ComputedRef<PreferenceWrites | undefined> } {
  const { agent, me } = useWorkspace();
  const { locale } = useI18n();
  const readStatus = (): string | undefined => me?.status.value; // `me` may be left out by a caller's double of the workspace: then only the agent is followed
  watch(
    () => `${agent.value?.id ?? ''} ${String(agent.value?.preferences !== undefined)} ${readStatus() ?? ''}`, // one value: a read of the same agent that changes none of these is the layout's
    () => (answeredWithout(agent.value, readStatus()) ? refuseEarly() : holdWritesOf(agent.value)),
    { immediate: true, flush: 'sync' },
  );
  const writes = computed(() => (held.value !== undefined && agent.value?.preferences !== undefined && held.value.agentId === agent.value.id ? held.value.writes : undefined));
  const browserCopy = (): AgentPreferences => local.value ?? localPreferences(isPanelLocale(locale.value) ? locale.value : null);
  return {
    preferences: computed(() => writes.value?.current.value ?? browserCopy()),
    save: (change) => {
      if (writes.value !== undefined) return writes.value.write(change);
      if (answeredWithout(agent.value, readStatus())) return Promise.reject(notLoaded());
      const before = pendingEarly?.before ?? browserCopy();
      local.value = applyChange(browserCopy(), change);
      storeInboxCopy(local.value); // this browser's copy at once, for the next first paint: a caller keeps nothing itself, so `before` is the copy this change replaces
      return new Promise((resolve, reject) => {
        pendingEarly = { change: mergeChanges(pendingEarly?.change ?? {}, change), settlers: [...(pendingEarly?.settlers ?? []), { resolve, reject }], before };
      });
    },
    writes,
  };
}

/**
 * The layout's half (`layouts/default.vue`): it adopts every read of `GET /v1/me`, moves this browser's older choices to the API once, and applies the preferences:
 * the theme, the language and the time zone of the dates at once, the inbox's copy for the next first paint. The pages read `useAgentPreferences().preferences` for the rest.
 */
export function followAgentPreferences(): void {
  const { agent } = useWorkspace();
  const { preferences, save } = useAgentPreferences();
  const { locale, setLocale } = useI18n();
  const theme = useThemePreference();

  watch(
    () => agent.value?.preferences,
    (server) => {
      if (server === undefined || agent.value === undefined) return;
      // Started here too, not only by the watcher of `useAgentPreferences`: that one does not run on a read of the same agent (after the preferences were let go), two sync
      // watchers of one source run in no order to rely on, and the move below needs the writes.
      holdWritesOf(agent.value);
      const current = held.value?.writes;
      if (current === undefined) return;
      current.adopt(server);
      const agentId = agent.value.id;
      if (isMigrated(agentId)) return;
      const older = { theme: readStoredThemePreference(), layout: readStoredLayout(), locale: isPanelLocale(locale.value) ? locale.value : undefined };
      const sentEarly = held.value?.agentId === agentId ? held.value.sentEarlyChange : undefined; // already on its way: not moved again
      const change = Object.fromEntries(
        Object.entries(migrationOf(server, { ...older, browserLocale: browserLocaleOf(globalThis.navigator?.languages ?? []) })).filter(([key]) => sentEarly === undefined || !(key in sentEarly)),
      ) as PreferenceChange;
      if (Object.keys(change).length === 0) return markMigrated(agentId);
      save(change).then(
        () => markMigrated(agentId),
        async () => {
          // Tried again at the next load: once the API's values were applied, this browser's copy gets the older choices back (the language keeps its cookie).
          await nextTick();
          if (older.theme !== undefined) storeThemePreference(older.theme);
          if (older.layout !== undefined) storeLayout(older.layout);
        },
      );
    },
    { immediate: true, flush: 'sync' }, // before the copy below follows the API's values: the older choices are read from this browser as they were
  );

  watch(
    preferences,
    (next) => {
      // Also this browser's copy: as it is it repeats what the head script and the i18n cookie applied; with a change saved before the API answered, it applies it at once.
      if (theme.preference.value !== next.theme) theme.choose(next.theme);
      if (next.locale !== null && locale.value !== next.locale) void setLocale(next.locale);
      setDisplayTimeZone(next.timeZone); // ADR-0102 §5.4: the dates the panel shows; none chosen, the browser's
      storeInboxCopy(next);
    },
    { immediate: true },
  );
}
