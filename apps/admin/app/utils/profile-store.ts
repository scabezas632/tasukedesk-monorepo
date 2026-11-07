import { ref, shallowRef } from 'vue';
import type { AgentAvatar, AgentPreferences, AgentProfile, OidcAuthorization } from '@tasuke/sdk';
import { problemCode } from './problem';

type Api = <T>(url: string, options?: { method?: string; body?: unknown }) => Promise<T>;
type Outcome = { readonly ok: true } | { readonly ok: false; readonly code: string };
/** The cards whose `role=status` line says what was just saved. */
export type ProfileCard = 'identity' | 'access' | 'preferences' | 'notifications';
type PreferenceKey = Exclude<keyof AgentPreferences, 'notifications'>;

/**
 * ADR-0102 §5, §2, §4: the profile page's state and every change it sends. A preference is saved at once (no save button): the value shows straight away, the API answers the
 * preferences whole, and the card's status line says what was saved; a refusal puts the value back and keeps its code under the field, with a retry. Avatar and identity
 * changes answer an outcome the page words by its code. `changed` tells the rest of the panel (`GET /v1/me`: the rail's image, the bell's choices) to read again.
 */
export function profileStore(deps: { readonly api: Api; readonly initial: AgentProfile; readonly changed: () => void }) {
  const profile = shallowRef<AgentProfile>(deps.initial);
  const status = ref<Partial<Record<ProfileCard, string>>>({});
  const errors = ref<Record<string, string | undefined>>({});
  const retries = new Map<string, () => Promise<void>>();

  const setPreferences = (preferences: AgentPreferences): void => {
    profile.value = { ...profile.value, preferences };
  };

  async function patch(field: string, card: ProfileCard, body: Record<string, unknown>, optimistic: AgentPreferences, said: string): Promise<void> {
    const before = profile.value.preferences;
    setPreferences(optimistic);
    errors.value = { ...errors.value, [field]: undefined };
    status.value = { ...status.value, [card]: undefined };
    try {
      setPreferences(await deps.api<AgentPreferences>('/api/me/preferences', { method: 'PATCH', body }));
      retries.delete(field);
      status.value = { ...status.value, [card]: said };
      deps.changed();
    } catch (error) {
      setPreferences(before);
      errors.value = { ...errors.value, [field]: problemCode(error) };
      retries.set(field, () => patch(field, card, body, optimistic, said));
    }
  }

  const avatarChange = async (send: () => Promise<AgentAvatar | null>): Promise<Outcome> => {
    try {
      const avatar = await send();
      profile.value = { ...profile.value, avatar };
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
      patch(key, card, { [key]: value }, { ...profile.value.preferences, [key]: value }, said),
    /** ADR-0102 §6.3: whether one kind ALSO sounds and pops up on PANEL. */
    saveNotification: (kind: string, alerts: boolean, said: string): Promise<void> => {
      const current = profile.value.preferences.notifications;
      const next = { ...current, [kind]: { ...current[kind], PANEL: alerts } };
      return patch(`notifications.${kind}`, 'notifications', { notifications: { [kind]: { PANEL: alerts } } }, { ...profile.value.preferences, notifications: next }, said);
    },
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
        profile.value = { ...profile.value, identities: profile.value.identities.filter((identity) => identity.provider !== provider) };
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
