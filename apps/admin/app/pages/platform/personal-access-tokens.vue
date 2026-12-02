<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import PersonalAccessTokensPanel from '../../components/platform/PersonalAccessTokensPanel.vue';
import { usePersonalAccessTokensScreen } from '../../composables/usePersonalAccessTokensScreen';

/**
 * ADR-0131 §4: «Tokens de acceso personal» of the organization, for its administrator: the switch that lets agents create them (off by default) and the tokens of every agent, which it revokes.
 * A token's secret never comes here: the API returns a prefix only, and creating is the agent's own, in «Mi perfil».
 */
const { t } = useI18n();
useHead({ title: () => t('platform.personalAccessTokens.title') });

const { list, filter, enabled, agents, meId, screen, switching, setEnabled, revoke, retry, stale, loadMoreError } = usePersonalAccessTokensScreen();
</script>

<template>
  <ConfigPage
    :title="t('platform.personalAccessTokens.title')"
    :description="t('platform.personalAccessTokens.description')"
    product-name=""
    audience="platform"
    section="access"
    :state="screen.state"
    :code="screen.state === 'error' ? screen.code : undefined"
    @retry="retry"
  >
    <PersonalAccessTokensPanel
      v-model:filter="filter"
      :enabled="enabled"
      :switch-busy="switching"
      :tokens="list.state.items"
      :agents="agents"
      :me-id="meId"
      :revoke="revoke"
      :has-more="list.state.nextCursor !== null"
      :loading-more="list.state.loadingMore"
      :load-more-error="loadMoreError"
      :stale="stale"
      @change="setEnabled"
      @load-more="list.loadMore()"
      @reload="list.reload()"
    />
  </ConfigPage>
</template>
