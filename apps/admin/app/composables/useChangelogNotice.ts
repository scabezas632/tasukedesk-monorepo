import { computed, ref, toValue, watch } from 'vue';
import type { ComputedRef, MaybeRefOrGetter } from 'vue';
import { RELEASES } from '../changelog/releases';
import type { ChangelogRelease } from '../utils/changelog';
import { hasUnseenRelease, laterRelease, readSeenRelease, releaseToAnnounce, storeSeenRelease } from '../utils/changelog-notice';
import { browserStorage } from '../utils/inbox-layout';
import type { LayoutStorage } from '../utils/inbox-layout';

/** The page that lists every release: nothing is announced over it, the agent is already reading the changes. */
const CHANGELOG_PATH = '/changelog';

/**
 * The newest release each agent has seen, shared by every part of the panel that asks (the rail, the announcement, the page), so reading «Cambios recientes» takes «Nuevo» away at
 * once. The browser's storage is read once per agent; when it keeps nothing, this is what the panel remembers until the page is reloaded.
 */
const seen = ref(new Map<string, string | null>());

/** For the tests: forget what was read, as a reload does. */
export function forgetChangelogNotice(): void {
  seen.value = new Map();
}

export interface ChangelogNotice {
  /** «Nuevo» at the version in the rail: the newest release is one the agent has not seen. */
  readonly unseen: ComputedRef<boolean>;
  /** The release whose changes the panel opens once for this agent, or nothing: never before the agent is known, never on «Cambios recientes» itself. */
  readonly announcement: ComputedRef<ChangelogRelease | null>;
  /** The agent has seen the changes of this release (the announcement was closed). */
  markSeen(version: string): void;
  /** The agent has seen every release (they read «Cambios recientes»). */
  markAllSeen(): void;
}

/** What the panel says about «Cambios recientes» for the agent signed in (`agentId`, unknown while the account loads) on the page at `path`. `releases` go newest first. */
export function useChangelogNotice(options: {
  agentId: MaybeRefOrGetter<string | undefined>;
  path?: MaybeRefOrGetter<string>;
  releases?: readonly ChangelogRelease[];
  storage?: LayoutStorage | null;
}): ChangelogNotice {
  const releases = options.releases ?? RELEASES;
  const storage = options.storage === undefined ? browserStorage() : options.storage;

  watch(
    () => toValue(options.agentId),
    (agentId) => {
      if (agentId !== undefined && !seen.value.has(agentId)) seen.value.set(agentId, readSeenRelease(agentId, storage));
    },
    { immediate: true },
  );

  /** The newest release the agent has seen; `undefined` while the agent is not known. */
  const agentSeen = computed(() => {
    const agentId = toValue(options.agentId);
    return agentId === undefined || !seen.value.has(agentId) ? undefined : (seen.value.get(agentId) ?? null);
  });

  function markSeen(version: string): void {
    const agentId = toValue(options.agentId);
    if (agentId === undefined || agentSeen.value === undefined) return;
    const later = laterRelease(agentSeen.value, version);
    seen.value.set(agentId, later);
    storeSeenRelease(agentId, later, storage);
  }

  return {
    unseen: computed(() => agentSeen.value !== undefined && hasUnseenRelease(releases, agentSeen.value)),
    announcement: computed(() => (agentSeen.value === undefined || toValue(options.path) === CHANGELOG_PATH ? null : releaseToAnnounce(releases, agentSeen.value))),
    markSeen,
    markAllSeen: () => {
      if (releases[0] !== undefined) markSeen(releases[0].version);
    },
  };
}
