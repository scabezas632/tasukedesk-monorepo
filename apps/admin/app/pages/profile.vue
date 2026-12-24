<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue';
import type { AgentPreferences, AgentProfile, MyPersonalAccessTokenList, MySubscription, OwnMcpGrant, OwnMcpGrants, PersonalAccessToken } from '@tasuke/sdk';
import ConfigPage from '../components/config/ConfigPage.vue';
import AvatarCropDialog from '../components/profile/AvatarCropDialog.vue';
import ProfileAccessCard from '../components/profile/ProfileAccessCard.vue';
import ProfileConnectedAisCard from '../components/profile/ProfileConnectedAisCard.vue';
import ProfileIdentityCard from '../components/profile/ProfileIdentityCard.vue';
import ProfileNotificationsCard from '../components/profile/ProfileNotificationsCard.vue';
import ProfilePersonalAccessTokensCard from '../components/profile/ProfilePersonalAccessTokensCard.vue';
import ProfilePreferencesCard from '../components/profile/ProfilePreferencesCard.vue';
import ProfileSubscriptionsCard from '../components/profile/ProfileSubscriptionsCard.vue';
import { mcpClientDisplayName } from '../utils/ai-assistants';
import { applicationsOf } from '../utils/applications';
import { VIEWS } from '../utils/navigation';
import { problemCode } from '../utils/problem';
import { createPersonalAccessToken } from '../utils/personal-access-tokens';
import type { NewPersonalAccessToken } from '../utils/personal-access-tokens';
import { identityRows, linkableProviders, linkOutcome, providerPicture } from '../utils/profile';
import { useAgentPreferences } from '../composables/useAgentPreferences';
import { useSlackDirectMessages } from '../composables/useSlackDirectMessages';
import { useSubscriptions } from '../composables/useSubscriptions';
import { profileStore } from '../utils/profile-store';
import type { ProfileStore } from '../utils/profile-store';

/**
 * ADR-0102 §1: «Mi perfil», the agent's own page, opened from their name at the foot of the rail. Seven cards, each saving at once: identity (image, name, e-mail), access
 * (linked accounts), «IAs conectadas» (the AI clients the agent authorized, ADR-0103 §7), «Tokens de acceso personal» (the agent's credentials for the REST API, ADR-0131 §4),
 * preferences, «Mis suscripciones» (the contacts and companies the agent follows, ADR-0140 §1) and notifications (with a Slack column, ADR-0140 §3). Only the agent edits it, and the API decides every change (golden rule 9); roles and teams stay with the administrators.
 */
const { t, te } = useI18n();
const api = useApi();
const route = useRoute();
const router = useRouter();
const { me, agent, mcpUrl } = useWorkspace();
useHead({ title: () => t('profile.title') });

const read = useAsyncData('profile', () => api<AgentProfile>('/api/me/profile'));
const providers = useFetch<ReadonlyArray<{ name: string; label: string }>>('/api/auth/providers', { key: 'profile-providers', $fetch: api, default: () => [] });
/** ADR-0103 §7: the agent's own OAuth grants of MCP clients; read apart from the profile, so a failure here leaves the other cards working. */
const grants = useFetch<OwnMcpGrants>('/api/me/mcp-grants', { key: 'profile-mcp-grants', $fetch: api });
/** ADR-0131 §4: the agent's own personal access tokens and whether the organization lets them create more; read apart from the profile, so a failure here leaves the other cards working. */
const tokens = useFetch<MyPersonalAccessTokenList>('/api/me/personal-access-tokens', { key: 'profile-personal-access-tokens', $fetch: api, query: { limit: 100 } });
const tokensStatus = ref<string | undefined>();
/** ADR-0140 §1: what the agent follows, and §3, §5: whether Slack direct messages can reach them; each read apart, so a failure here leaves the other cards working. */
const subscriptions = useSubscriptions();
const subscriptionsStatus = ref<string | undefined>();
const slackDirectMessages = useSlackDirectMessages();
void subscriptions.load();
void slackDirectMessages.load();
const { writes } = useAgentPreferences();
const store = shallowRef<ProfileStore | undefined>();
/** The page's preferences are the panel's (the rail's language and theme write the same ones, ADR-0102 §1.1), so the store waits for both reads. */
watch(
  [() => read.data.value, writes],
  ([loaded, shared]) => {
    if (loaded != null && shared !== undefined && store.value === undefined) store.value = profileStore({ api: api as never, initial: loaded, writes: shared, changed: () => void me.refresh() });
  },
  { immediate: true },
);
const profile = computed(() => store.value?.profile.value);
const state = computed(() => (profile.value !== undefined ? 'ready' : read.error.value ? 'error' : 'loading'));

/** The outcome of a link the browser came back with (`?link=`), said once: the parameter leaves the address so a reload does not say it again. */
const outcome = ref(linkOutcome(route.query));
if (outcome.value !== undefined) {
  void router.replace({ query: Object.fromEntries(Object.entries(route.query).filter(([name]) => name !== 'link')) });
}

/** ADR-0170 §9: who only has a role in Dojo is offered nothing about tickets. */
const hasDesk = computed(() => agent.value === undefined || applicationsOf(agent.value).includes('desk'));
const views = computed(() => VIEWS.map((view) => ({ value: view, label: t(`shell.queue.${view}`) })));
const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
const timeZones = (() => {
  try {
    return Intl.supportedValuesOf('timeZone');
  } catch {
    return [browserZone];
  }
})();

const cropping = ref(false);
const avatarRefusal = ref<string | undefined>();
const avatarBusy = ref<'provider' | 'remove' | undefined>();

async function uploadAvatar(image: Blob): Promise<{ ok: true } | { ok: false; code: string }> {
  const current = store.value;
  if (current === undefined) return { ok: false, code: 'UNKNOWN' };
  const done = await current.upload(image);
  if (done.ok) {
    avatarRefusal.value = undefined;
    current.say('identity', t('profile.identity.savedImage'));
  }
  return done;
}

async function avatarChange(kind: 'provider' | 'remove'): Promise<void> {
  const current = store.value;
  if (current === undefined || profile.value === undefined) return;
  avatarBusy.value = kind;
  avatarRefusal.value = undefined;
  const provider = providerPicture(profile.value) ?? '';
  const done = kind === 'provider' ? await current.fromProvider() : await current.removeAvatar();
  avatarBusy.value = undefined;
  if (!done.ok) {
    avatarRefusal.value = done.code;
    return;
  }
  current.say('identity', kind === 'provider' ? t('profile.identity.savedProvider', { provider }) : t('profile.identity.removed'));
}

async function unlink(provider: string): Promise<{ ok: true } | { ok: false; code: string }> {
  const current = store.value;
  if (current === undefined) return { ok: false, code: 'UNKNOWN' };
  const label = identityRows(current.profile.value).find((row) => row.provider === provider)?.label ?? provider;
  const done = await current.unlink(provider);
  if (done.ok) current.say('access', t('profile.access.unlink.done', { provider: label }));
  return done;
}

async function startLink(provider: string): Promise<{ ok: true } | { ok: false; code: string }> {
  const current = store.value;
  if (current === undefined) return { ok: false, code: 'UNKNOWN' };
  const started = await current.startLink(provider);
  if (!started.ok) return started;
  window.location.assign(started.authorizationUrl); // the provider's account chooser; the BFF's callback brings the browser back here
  return { ok: true };
}

/**
 * Revokes a grant at once, then reads the list again. One that was already gone (revoked from another tab, expired, replaced) settles it too: the dialog closes,
 * the list is read again and the status line says the connection no longer existed. Any other refusal stays in the dialog, to try again.
 */
async function revokeGrant(grant: OwnMcpGrant): Promise<{ ok: true } | { ok: false; code: string }> {
  let said = t('profile.connectedAis.revoke.done', { client: mcpClientDisplayName(t, te, grant.client, grant.clientName) });
  try {
    await api(`/api/me/mcp-grants/${encodeURIComponent(grant.id)}`, { method: 'DELETE' });
  } catch (error) {
    const refused = problemCode(error);
    if (refused !== 'MCP_GRANT_NOT_FOUND') return { ok: false, code: refused };
    said = t('profile.connectedAis.revoke.alreadyGone', { client: mcpClientDisplayName(t, te, grant.client, grant.clientName) });
  }
  await grants.refresh();
  store.value?.say('connectedAis', said);
  return { ok: true };
}

/** The token of a new personal access token goes from the answer of the BFF to the card's dialog and nowhere else: this page never keeps it. */
const createToken = (input: NewPersonalAccessToken) => createPersonalAccessToken((url, options) => api(url, options as never), input);

async function tokenCreated(name: string): Promise<void> {
  tokensStatus.value = t('profile.personalAccessTokens.created', { name });
  await tokens.refresh();
}

/** Revokes a token at once, then reads the list again. One that was already gone settles it too: the list is read again and the dialog closes. */
async function revokeToken(token: PersonalAccessToken): Promise<{ ok: true } | { ok: false; code: string }> {
  try {
    await api(`/api/me/personal-access-tokens/${encodeURIComponent(token.id)}/revocation`, { method: 'POST' });
  } catch (error) {
    const refused = problemCode(error);
    if (refused !== 'PERSONAL_ACCESS_TOKEN_NOT_FOUND') return { ok: false, code: refused };
  }
  tokensStatus.value = t('profile.personalAccessTokens.revoke.done', { name: token.name });
  await tokens.refresh();
  return { ok: true };
}

/** Unfollows at once; one that was never followed settles it too (the API changes nothing). Any refusal stays on the card, to try again. */
async function unfollow(item: MySubscription): Promise<{ ok: true } | { ok: false; code: string }> {
  try {
    await subscriptions.unfollow(item.target, item.targetId);
  } catch (error) {
    return { ok: false, code: problemCode(error) };
  }
  subscriptionsStatus.value = item.name === null ? t('profile.subscriptions.removedUnreadable') : t('profile.subscriptions.removed', { name: item.name });
  await subscriptions.load();
  return { ok: true };
}

const savePreference = (key: Exclude<keyof AgentPreferences, 'notifications'>, value: AgentPreferences[typeof key], said: string): void => {
  void store.value?.savePreference('preferences', key, value, said);
};
const retry = (field: string): void => void store.value?.retry(field);
const code = computed(() => (read.error.value ? problemCode(read.error.value) : undefined));
</script>

<template>
  <ConfigPage
    :title="t('profile.title')"
    :description="t('profile.description')"
    :product-name="t('profile.context')"
    audience="member"
    :state="state"
    :code="code"
    @retry="read.refresh()"
  >
    <div
      v-if="profile !== undefined && store !== undefined"
      class="profile"
    >
      <ProfileIdentityCard
        :profile="profile"
        :status="store.status.value.identity"
        :refusal="avatarRefusal"
        :busy="avatarBusy"
        @change="cropping = true"
        @from-provider="avatarChange('provider')"
        @remove="avatarChange('remove')"
      />
      <ProfileAccessCard
        :rows="identityRows(profile)"
        :linkable="linkableProviders(profile, providers.data.value ?? [])"
        :status="store.status.value.access"
        :outcome="outcome"
        :unlink="unlink"
        :start-link="startLink"
      />
      <ProfileConnectedAisCard
        :grants="grants.data.value?.items"
        :failed="grants.data.value == null && grants.error.value != null"
        :mcp-url="mcpUrl"
        :status="store.status.value.connectedAis"
        :revoke="revokeGrant"
        @retry="grants.refresh()"
      />
      <ProfilePersonalAccessTokensCard
        :tokens="tokens.data.value?.items"
        :enabled="tokens.data.value?.enabled === true"
        :failed="tokens.data.value == null && tokens.error.value != null"
        :status="tokensStatus"
        :create-token="createToken"
        :revoke="revokeToken"
        @created="tokenCreated"
        @retry="tokens.refresh()"
      />
      <ProfilePreferencesCard
        :desk="hasDesk"
        :preferences="profile.preferences"
        :errors="store.errors.value"
        :status="store.status.value.preferences"
        :views="views"
        :time-zones="timeZones"
        :browser-zone="browserZone"
        @save="savePreference"
        @retry="retry"
      />
      <ProfileSubscriptionsCard
        v-if="hasDesk"
        :items="subscriptions.status.value === 'ready' ? subscriptions.items.value : undefined"
        :failed="subscriptions.status.value === 'error'"
        :status="subscriptionsStatus"
        :remove="unfollow"
        @retry="subscriptions.load()"
      />
      <ProfileNotificationsCard
        v-if="hasDesk"
        :notifications="profile.preferences.notifications"
        :errors="store.errors.value"
        :status="store.status.value.notifications"
        :slack-status="slackDirectMessages.status.value"
        :slack-failed="slackDirectMessages.failed.value"
        @save="(kind, alerts, said) => void store?.saveNotification(kind, alerts, said)"
        @save-slack="(kind, on, said) => void store?.saveNotification(kind, on, said, 'SLACK')"
        @retry="retry"
        @retry-slack="slackDirectMessages.load()"
      />
      <AvatarCropDialog
        :open="cropping"
        :name="profile.displayName"
        :save="uploadAvatar"
        @close="cropping = false"
      />
    </div>
  </ConfigPage>
</template>

<style scoped>
.profile {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  max-inline-size: 48rem;
}
</style>
