<script setup lang="ts">
import { computed } from 'vue';
import type { KnowledgeSettings } from '@tasuke/sdk';
import ConfigCard from '../config/ConfigCard.vue';
import ConfigFirstUse from '../config/ConfigFirstUse.vue';
import UiButton from '../ui/UiButton.vue';

/** ADR-0176 §1, «Portal de la academia» (presentational): whether the academy of the product is also at a portal, its own or that of a group, and the way to the page where its own is set up. */
const props = defineProps<{ settings: KnowledgeSettings }>();
const { t } = useI18n();
const own = computed(() => props.settings.portal !== null && !props.settings.portal.ofGroup);
</script>

<template>
  <ConfigCard
    class="setting"
    data-part="academy-portal"
    :title="t('dojo.portal.title')"
    :purpose="t('dojo.portal.card.purpose')"
    :state="settings.portal ? 'on' : 'off'"
  >
    <div
      v-if="settings.portal"
      class="setting__body"
    >
      <dl class="facts">
        <dt>{{ t('dojo.portal.card.address') }}</dt>
        <dd>{{ settings.portal.url }}</dd>
      </dl>
      <p
        v-if="!own"
        class="cfg-muted of-group"
      >
        {{ t('dojo.portal.card.ofGroup') }}
      </p>
      <div class="cfg-card__foot setting__foot">
        <NuxtLink
          class="go"
          to="/dojo/settings/portal"
        >
          {{ t(own ? 'dojo.portal.card.change' : 'dojo.portal.card.setUp') }}
        </NuxtLink>
      </div>
    </div>
    <div
      v-else
      class="setting__body"
    >
      <ConfigFirstUse>
        <NuxtLink
          v-slot="{ href, navigate }"
          to="/dojo/settings/portal"
          custom
        >
          <UiButton
            variant="secondary"
            :href="href ?? '/dojo/settings/portal'"
            @click="navigate"
          >
            {{ t('dojo.portal.card.setUp') }}
          </UiButton>
        </NuxtLink>
      </ConfigFirstUse>
    </div>
  </ConfigCard>
</template>

<style scoped>
/* As the cards beside it (`SettingDialog`): one height for the row, and the action at the foot. */
.setting {
  grid-template-rows: auto 1fr;
}

.setting__body {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
}

.setting__foot {
  margin-block-start: auto;
}

.facts {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-2);
  margin: 0;
  font-size: var(--text-sm);
}

.facts dt {
  color: var(--color-ink-muted);
}

.facts dd {
  min-width: 0;
  margin: 0;
  font-weight: 700;
  overflow-wrap: anywhere;
}

.of-group {
  font-size: var(--text-sm);
}

.go {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  color: var(--color-action-text);
  text-decoration: none;
  text-underline-offset: 0.2em;
}

.go:hover {
  text-decoration: underline;
}
</style>
