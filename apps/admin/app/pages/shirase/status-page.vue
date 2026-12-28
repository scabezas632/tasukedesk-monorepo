<script setup lang="ts">
import ConfigPage from '../../components/config/ConfigPage.vue';
import StatusPagesPanel from '../../components/shirase/status/StatusPagesPanel.vue';
import UiNotice from '../../components/ui/UiNotice.vue';
import { useKeptPage } from '../../composables/useBulletins';
import { useStatusPages } from '../../composables/useStatusPages';

/** ADR-0173 §8: Shirase › «Página de estado», what anybody with a link sees of the systems. */
const { t } = useI18n();
useHead({ title: () => t('shirase.statusPage.title') });
const { agent } = useWorkspace();
const pages = useStatusPages();
const { state, code, stale, retry } = useKeptPage(pages);
</script>

<template>
  <ConfigPage
    :title="t('shirase.statusPage.title')"
    :description="t('shirase.statusPage.description')"
    product-name=""
    :state="state"
    :code="code"
    @retry="retry"
  >
    <div class="status-page">
      <UiNotice
        v-if="stale"
        tone="warning"
        data-part="stale"
      >
        {{ t('inbox.stale') }}
      </UiNotice>
      <StatusPagesPanel
        :pages="pages.data.value!"
        :administers="agent?.platformAdmin === true"
        :actions="pages.actions"
      />
    </div>
  </ConfigPage>
</template>

<style scoped>
.status-page {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}
</style>
