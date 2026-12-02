import { computed, ref, watch } from 'vue';
import type { AdminPersonalAccessToken, PersonalAccessTokensSetting } from '@tasuke/sdk';
import { readAgentChoices } from '../utils/personal-access-tokens';
import type { AgentChoice } from '../utils/personal-access-tokens';
import { createPagedList } from '../utils/paged-list';
import { platformScreenState } from '../utils/platform-screen';
import { problemCode, problemMessageKey } from '../utils/problem';
import { pushToast } from '../utils/toasts';

const PAGE = 50;

/**
 * ADR-0131 §4: what the organization's page of personal access tokens shares: the switch, the agents that name the owners of the tokens and filter the list, the tokens of every agent page by
 * page, and the two things the administrator does (turn the switch on or off, revoke a token). Nothing is asked of the API for who is not a platform admin. The data is held by the page, so it goes with
 * it when the agent leaves; the API decides who may read and change, and audits it.
 */
export function usePersonalAccessTokensScreen() {
  const i18n = useI18n();
  const { t } = i18n;
  const api = useApi();
  const { me, agent, organizationPending } = useWorkspace();
  const entitled = computed(() => agent.value?.platformAdmin === true);

  const setting = useAsyncData('personal-access-tokens-setting', () => (entitled.value ? api<PersonalAccessTokensSetting>('/api/personal-access-tokens-setting') : Promise.resolve(null)), { watch: [entitled] });
  const agents = useAsyncData<AgentChoice[] | null>('personal-access-tokens-agents', () => (entitled.value ? readAgentChoices((url) => api(url)) : Promise.resolve(null)), { watch: [entitled] });
  const list = createPagedList<AdminPersonalAccessToken>({ api: api, url: '/api/personal-access-tokens', limit: PAGE });
  const filter = ref('');
  watch(
    [entitled, filter],
    ([allowed, agentId]) => {
      if (allowed) void list.load({ agentId });
    },
    { immediate: true },
  );

  const failure = (error: unknown): string | undefined => (error === undefined || error === null ? undefined : problemCode(error));
  const screen = computed(() =>
    platformScreenState({
      workspaceLoading: (me.status.value === 'pending' && agent.value === undefined) || organizationPending.value,
      workspaceError: failure(me.error.value),
      entitled: entitled.value,
      dataError: failure(setting.error.value) ?? failure(agents.error.value) ?? failure(list.state.error),
      dataReady: list.state.status === 'ready' && setting.data.value != null && agents.data.value != null,
    }),
  );

  const switching = ref(false);
  /** Turns the switch on or off. A refusal says so and reads the switch again, so the page shows what the API has, never what was asked. */
  async function setEnabled(enabled: boolean): Promise<void> {
    switching.value = true;
    try {
      setting.data.value = await api<PersonalAccessTokensSetting>('/api/personal-access-tokens-setting', { method: 'PUT', body: { enabled } });
      pushToast({ kind: 'success', message: t(enabled ? 'platform.personalAccessTokens.switch.on' : 'platform.personalAccessTokens.switch.off') });
    } catch (error) {
      pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(error), (key) => i18n.te(key))) });
      await setting.refresh();
    } finally {
      switching.value = false;
    }
  }

  /** Revokes the token of any agent at once, then reads the list again. A refusal comes back as its code for the dialog to say in words. */
  async function revoke(token: AdminPersonalAccessToken): Promise<{ ok: true } | { ok: false; code: string }> {
    try {
      await api(`/api/personal-access-tokens/${encodeURIComponent(token.id)}/revocation`, { method: 'POST' });
    } catch (error) {
      return { ok: false, code: problemCode(error) };
    }
    pushToast({ kind: 'success', message: t('platform.personalAccessTokens.revoked') });
    await list.reload();
    return { ok: true };
  }

  const listRead = (): Promise<void> | undefined => {
    if (list.state.status === 'error') return list.load();
    return list.state.stale || list.state.loadMoreError !== undefined ? list.reload() : undefined;
  };

  return {
    list,
    filter,
    enabled: computed(() => setting.data.value?.enabled),
    agents: computed(() => agents.data.value ?? []),
    /** ADR-0134 §3: the logged-in agent, who goes first in the agent filter. */
    meId: computed(() => agent.value?.id),
    screen,
    switching,
    setEnabled,
    revoke,
    retry: (): Promise<unknown> => Promise.all([me.refresh(), entitled.value ? setting.refresh() : undefined, entitled.value ? agents.refresh() : undefined, entitled.value ? listRead() : undefined]),
    /** The rows on screen are the last ones read: a reload after an action failed. */
    stale: computed(() => list.state.stale),
    loadMoreError: computed(() => failure(list.state.loadMoreError)),
  };
}
