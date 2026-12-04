import { computed, ref, shallowRef } from 'vue';
import type { AgentAvatar, AgentPreferences, AgentProfile, OidcAuthorization } from '@tasuke/sdk';
import type { PreferenceChange, PreferenceKey, PreferenceWrites } from './preference-writes';
import { problemCode } from './problem';

type Api = <T>(url: string, options?: { method?: string; body?: unknown }) => Promise<T>;
type Outcome = { readonly ok: true } | { readonly ok: false; readonly code: string };
/** The cards whose `role=status` line says what was just saved. */
export type ProfileCard = 'identity' | 'access' | 'connectedAis' | 'preferences' | 'notifications';

/**
 * ADR-0102 §5, §2, §4: the profile page's state and every change it sends. A preference is saved at once (no save button) through the panel's one set of preferences
 * (`writes`, shared with the rail and the inbox): the value shows straight away, and the card's status line says what was saved; a refusal puts back that value only and
 * keeps its code under the field, with a retry. Avatar and identity changes answer an outcome the page words by its code. `changed` tells the rest of the panel
 * (`GET /v1/me`: the rail's image) to read again.
 */
export function profileStore(deps: { readonly api: Api; readonly initial: AgentProfile; readonly writes: PreferenceWrites; readonly changed: () => void }) {
  const own = shallowRef<AgentProfile>(deps.initial);
  /** The profile as the page shows it: its preferences are the panel's, never a copy of their own. */
  const profile = computed<AgentProfile>(() => ({ ...own.value, preferences: deps.writes.current.value }));
  const status = ref<Partial<Record<ProfileCard, string>>>({});
  const errors = ref<Record<string, string | undefined>>({});
  const retries = new Map<string, () => Promise<void>>();

  async function patch(field: string, card: ProfileCard, change: PreferenceChange, said: string): Promise<void> {
    errors.value = { ...errors.value, [field]: undefined };
    status.value = { ...status.value, [card]: undefined };
    try {
      await deps.writes.write(change);
      retries.delete(field);
      status.value = { ...status.value, [card]: said };
    } catch (error) {
      errors.value = { ...errors.value, [field]: problemCode(error) };
      retries.set(field, () => patch(field, card, change, said));
    }
  }

  const avatarChange = async (send: () => Promise<AgentAvatar | null>): Promise<Outcome> => {
    try {
      const avatar = await send();
      own.value = { ...own.value, avatar };
      deps.changed();
      return { ok: true };
    } catch (error) {
      return { ok: false, code: problemCode(error) };
    }
  };

  return {
    profile,
    status,
    errors,
    /** One preference, saved at once; `said` is the status line («Tema: Oscuro»). */
    savePreference: <K extends PreferenceKey>(card: ProfileCard, key: K, value: AgentPreferences[K], said: string): Promise<void> =>
      patch(key, card, { [key]: value }, said),
    /** ADR-0102 §6.3: whether one kind ALSO sounds and pops up on PANEL; ADR-0140 §3: or, with `channel` `SLACK`, whether it also reaches the agent as a Slack direct message. */
    saveNotification: (kind: string, on: boolean, said: string, channel: 'PANEL' | 'SLACK' = 'PANEL'): Promise<void> =>
      patch(`notifications.${kind}`, 'notifications', { notifications: { [kind]: { [channel]: on } } }, said),
    /** Sends a refused change again. */
    retry: (field: string): Promise<void> => retries.get(field)?.() ?? Promise.resolve(),
    /** Says what was saved on a card's status line (an avatar or an identity change). */
    say: (card: ProfileCard, said: string): void => {
      status.value = { ...status.value, [card]: said };
    },
    upload: (image: Blob): Promise<Outcome> =>
      avatarChange(() => {
        const form = new FormData();
        form.append('file', image, 'avatar');
        return deps.api<AgentAvatar>('/api/me/avatar', { method: 'PUT', body: form });
      }),
    fromProvider: (): Promise<Outcome> => avatarChange(() => deps.api<AgentAvatar>('/api/me/avatar/from-provider', { method: 'POST' })),
    removeAvatar: (): Promise<Outcome> =>
      avatarChange(async () => {
        await deps.api('/api/me/avatar', { method: 'DELETE' });
        return null;
      }),
    async unlink(provider: string): Promise<Outcome> {
      try {
        await deps.api(`/api/me/identities/${encodeURIComponent(provider)}`, { method: 'DELETE' });
        own.value = { ...own.value, identities: own.value.identities.filter((identity) => identity.provider !== provider) };
        return { ok: true };
      } catch (error) {
        return { ok: false, code: problemCode(error) };
      }
    },
    async startLink(provider: string): Promise<{ readonly ok: true; readonly authorizationUrl: string } | { readonly ok: false; readonly code: string }> {
      try {
        const { authorizationUrl } = await deps.api<Pick<OidcAuthorization, 'authorizationUrl'>>('/api/me/identities/link', { method: 'POST', body: { provider } });
        return { ok: true, authorizationUrl };
      } catch (error) {
        return { ok: false, code: problemCode(error) };
      }
    },
  };
}

export type ProfileStore = ReturnType<typeof profileStore>;
