<script setup lang="ts">
import type { SlackDirectMessagesSetting } from '@tasuke/sdk';
import UiCheckbox from '../ui/UiCheckbox.vue';
import { formatDate } from '../../utils/format';

/**
 * ADR-0140 §5, «Mensajes directos» (presentational): one setting of the organization, off by default, that lets Slack direct messages out to whoever asks for them in their profile. It
 * says the manifest of the app comes first (the «Mensajes» tab, read-only), since Tasuke Desk cannot read whether it is on. Either change is immediate; the parent saves it (the API decides
 * who may: the organization administrator, and audits it) and reads it again.
 */
defineProps<{ setting: SlackDirectMessagesSetting; busy?: boolean }>();
const emit = defineEmits<{ change: [enabled: boolean] }>();
const { t, locale } = useI18n();
</script>

<template>
  <section
    class="direct"
    aria-labelledby="slack-direct-messages"
    data-part="slack-direct-messages"
  >
    <h3 id="slack-direct-messages">
      {{ t('slack.directMessages.title') }}
    </h3>
    <p>{{ t('slack.directMessages.description') }}</p>
    <UiCheckbox
      :model-value="setting.enabled"
      :label="t('slack.directMessages.label')"
      :disabled="busy"
      @update:model-value="emit('change', $event)"
    />
    <p
      v-if="setting.updatedAt"
      class="direct__hint"
    >
      {{ t('slack.directMessages.updatedAt', { date: formatDate(setting.updatedAt, locale) }) }}
    </p>
  </section>
</template>

<style scoped>
.direct {
  display: grid;
  gap: var(--space-2);
}

.direct__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
