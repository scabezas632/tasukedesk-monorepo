import { shallowRef } from 'vue';
import type { ShallowRef } from 'vue';
import type { AgentPreferences } from '@tasuke/sdk';

/** A preference other than the notifications, which change one kind × channel at a time. */
export type PreferenceKey = Exclude<keyof AgentPreferences, 'notifications'>;
/** What one PATCH sends (ADR-0102 §5, §8): some preferences, and a sparse matrix of notice kind × channel. */
export type PreferenceChange = { readonly [K in PreferenceKey]?: AgentPreferences[K] } & { readonly notifications?: Readonly<Record<string, Readonly<Record<string, boolean>>>> };

/** One value a change touches: a preference (`['theme']`) or one channel of one kind (`['notifications', 'CUSTOMER_MESSAGE', 'PANEL']`). */
type Path = readonly [PreferenceKey] | readonly ['notifications', string, string];

const pathsOf = (change: PreferenceChange): Path[] =>
  Object.entries(change).flatMap(([key, value]): Path[] =>
    key === 'notifications'
      ? Object.entries((value ?? {}) as Record<string, Record<string, boolean>>).flatMap(([kind, channels]) => Object.keys(channels).map((channel): Path => ['notifications', kind, channel]))
      : [[key as PreferenceKey]],
  );

const idOf = (path: Path): string => path.join('.');

function read(from: AgentPreferences | PreferenceChange, path: Path): unknown {
  if (path[0] !== 'notifications') return (from as Record<string, unknown>)[path[0]];
  return from.notifications?.[path[1]]?.[path[2]];
}

function put(into: AgentPreferences, path: Path, value: unknown): AgentPreferences {
  if (path[0] !== 'notifications') return { ...into, [path[0]]: value };
  const [, kind, channel] = path;
  const channels: Record<string, boolean> = { ...into.notifications[kind] };
  if (value === undefined) delete channels[channel]; // a choice the API never stored goes back to unset
  else channels[channel] = value as boolean;
  const kinds: Record<string, Record<string, boolean>> = { ...into.notifications };
  if (Object.keys(channels).length === 0) delete kinds[kind];
  else kinds[kind] = channels;
  return { ...into, notifications: kinds };
}

/** The preferences with a change applied, as the panel shows them before the API answers. */
export const applyChange = (into: AgentPreferences, change: PreferenceChange): AgentPreferences => pathsOf(change).reduce((next, path) => put(next, path, read(change, path)), into);

/** Two changes as one, the later winning where both touch a value: the notifications merge kind by kind and channel by channel. */
export function mergeChanges(earlier: PreferenceChange, later: PreferenceChange): PreferenceChange {
  const kinds = [...new Set([...Object.keys(earlier.notifications ?? {}), ...Object.keys(later.notifications ?? {})])];
  const notifications = Object.fromEntries(kinds.map((kind) => [kind, { ...earlier.notifications?.[kind], ...later.notifications?.[kind] }]));
  return { ...earlier, ...later, ...(kinds.length === 0 ? {} : { notifications }) };
}

/**
 * ADR-0102 §5: the agent's preferences as the panel shows them, and every change it sends. A change shows at once (optimistic) and only the values it touches are its own:
 * the API's answer merges those values in, a refusal puts back what the API last confirmed for them, and either leaves alone a value a newer change touched since. So two
 * changes that overlap (the theme in the rail while the profile saves a notice) never undo each other, whichever answers first.
 */
export function preferenceWrites(deps: { readonly initial: AgentPreferences; readonly send: (change: PreferenceChange) => Promise<AgentPreferences> }) {
  const current: ShallowRef<AgentPreferences> = shallowRef(deps.initial);
  let confirmed = deps.initial;
  /** The newest change of each value still on its way, by the id of its path, with the path itself (an id is never split back: a kind may hold a dot). */
  const pending = new Map<string, { readonly path: Path; readonly change: number }>();
  /** Which change the confirmed value of each value came from: a late answer of an older change never replaces a newer one. */
  const confirmedBy = new Map<string, number>();
  let sequence = 0;

  return {
    current,
    /** Sends one change; it shows at once. A refusal puts its values back and is rethrown, for the caller to say. */
    async write(change: PreferenceChange): Promise<AgentPreferences> {
      const mine = ++sequence;
      const paths = pathsOf(change);
      let shown = current.value;
      for (const path of paths) {
        pending.set(idOf(path), { path, change: mine });
        shown = put(shown, path, read(change, path));
      }
      current.value = shown;
      const settle = (value: (path: Path) => unknown): void => {
        let next = current.value;
        for (const path of paths) {
          if (pending.get(idOf(path))?.change !== mine) continue; // a newer change of it is on its way, or already answered
          pending.delete(idOf(path));
          next = put(next, path, value(path));
        }
        current.value = next;
      };
      try {
        const answer = await deps.send(change);
        for (const path of paths) {
          if ((confirmedBy.get(idOf(path)) ?? 0) > mine) continue;
          confirmedBy.set(idOf(path), mine);
          confirmed = put(confirmed, path, read(answer, path));
        }
        settle((path) => read(answer, path));
        return current.value;
      } catch (error) {
        settle((path) => read(confirmed, path));
        throw error;
      }
    },
    /** The preferences read again from the API (`GET /v1/me`): they win, but for the values of a change still on its way. */
    adopt(server: AgentPreferences): void {
      confirmed = server;
      confirmedBy.clear();
      let next = server;
      for (const { path } of pending.values()) next = put(next, path, read(current.value, path));
      current.value = next;
    },
  };
}

export type PreferenceWrites = ReturnType<typeof preferenceWrites>;
