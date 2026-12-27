<script setup lang="ts">
import { MONITORING_PATH } from '../../../utils/monitoring';
import ConfigPage from '../../config/ConfigPage.vue';
import BulletinHead from '../BulletinHead.vue';

/** The frame of a page inside «Monitoreo»: the states of `ConfigPage` and, once ready, the head of the pages of Shirase, with the way back to the connections. `aside`: what is said beside the title. */
defineProps<{ title: string; state: 'ready' | 'loading' | 'forbidden' | 'error'; code?: string | undefined; aside?: string | undefined }>();
const emit = defineEmits<{ retry: [] }>();
const { t } = useI18n();
</script>

<template>
  <ConfigPage
    :title="title"
    product-name=""
    audience="platform"
    framed
    :state="state"
    :code="code"
    :breadcrumb="{ label: t('shirase.monitoring.title'), to: MONITORING_PATH }"
    @retry="emit('retry')"
  >
    <div class="page">
      <BulletinHead
        :overline="t('shirase.monitoring.title')"
        :title="title"
        :to="MONITORING_PATH"
        :back="t('shirase.monitoring.page.back')"
      >
        <span
          v-if="aside"
          class="cfg-muted"
          data-part="aside"
        >{{ aside }}</span>
      </BulletinHead>
      <slot />
    </div>
  </ConfigPage>
</template>

<style scoped>
.page {
  display: grid;
  gap: var(--space-4);
  padding: var(--space-5) var(--space-5) var(--space-6);
}

@media (max-width: 47.99rem) {
  .page {
    padding: var(--space-4) var(--space-3) var(--space-6);
  }
}
</style>
