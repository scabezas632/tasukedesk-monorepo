<script setup lang="ts">
import { ref } from 'vue';
import type { IntegrationContent } from '@tasuke/sdk';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiDialog from '../ui/UiDialog.vue';
import { formatDate } from '../../utils/format';

/**
 * ADR-0070, «Mostrar el contenido de los mensajes en las integraciones» (presentational): one setting of the organization, off by default. Turning it on is
 * immediate; turning it off first says that what was already posted stays in Slack under the workspace's retention (§4), since nothing is edited or deleted.
 * The parent saves it (the API decides who may: TENANT_ADMIN only) and reads it again.
 */
const props = withDefaults(defineProps<{ setting: IntegrationContent; busy?: boolean }>(), { busy: false });
const emit = defineEmits<{ change: [enabled: boolean] }>();
const { t, locale } = useI18n();

const confirming = ref(false);
// What the box shows: the saved value, back to it whenever the warning is dismissed.
const checked = ref(props.setting.contentInIntegrations);

function toggle(value: boolean): void {
  checked.value = value;
  if (value) emit('change', true);
  else confirming.value = true;
}
function cancel(): void {
  confirming.value = false;
  checked.value = props.setting.contentInIntegrations;
}
function turnOff(): void {
  confirming.value = false;
  emit('change', false);
}
</script>

<template>
  <section
    class="content"
    aria-labelledby="slack-content"
    data-part="integration-content"
  >
    <h3 id="slack-content">
      {{ t('slack.content.title') }}
    </h3>
    <p>{{ t('slack.content.description') }}</p>
    <ul class="content__facts">
      <li>{{ t('slack.content.facts.internal') }}</li>
      <li>{{ t('slack.content.facts.external') }}</li>
      <li>{{ t('slack.content.facts.attachments') }}</li>
      <li>{{ t('slack.content.facts.email') }}</li>
      <li>{{ t('slack.content.facts.customFields') }}</li>
    </ul>
    <UiCheckbox
      :model-value="checked"
      :label="t('slack.content.label')"
      :disabled="busy"
      @update:model-value="toggle"
    />
    <p
      v-if="setting.updatedAt"
      class="content__hint"
    >
      {{ t('slack.content.updatedAt', { date: formatDate(setting.updatedAt, locale) }) }}
    </p>
    <UiDialog
      :open="confirming"
      :title="t('slack.content.confirmOff.title')"
      @close="cancel"
    >
      <p>{{ t('slack.content.confirmOff.text') }}</p>
      <template #footer>
        <UiButton
          variant="secondary"
          data-part="cancel-content-off"
          @click="cancel"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="confirm-content-off"
          @click="turnOff"
        >
          {{ t('slack.content.confirmOff.submit') }}
        </UiButton>
      </template>
    </UiDialog>
  </section>
</template>

<style scoped>
.content {
  display: grid;
  gap: var(--space-2);
}

.content__facts {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding-inline-start: var(--space-4);
}

.content__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
