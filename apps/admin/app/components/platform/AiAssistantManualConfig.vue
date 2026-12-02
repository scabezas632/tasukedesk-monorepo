<script setup lang="ts">
import { ref } from 'vue';
import UiButton from '../ui/UiButton.vue';
import InstallationCopyField from '../installation/InstallationCopyField.vue';
import type { ManualConfig } from '../../utils/ai-assistants';

/**
 * ADR-0132 §3: the clients that cannot register by client metadata (Cursor, Gemini CLI) are given the public client id and the configuration to paste, next to the
 * MCP address. `config.snippet` is code (JSON), not copy; the id is public and carries no secret. A browser that refuses the clipboard leaves the text to copy by hand.
 */
const props = defineProps<{ client: string; config: ManualConfig }>();
const { t } = useI18n();
const copied = ref(false);
const failed = ref(false);

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.config.snippet);
    copied.value = true;
    failed.value = false;
  } catch {
    failed.value = true;
    copied.value = false;
  }
}
</script>

<template>
  <div
    class="manual"
    data-part="assistant-manual-config"
  >
    <p class="manual__label">
      {{ t('aiAssistants.manual.clientId') }}
    </p>
    <div data-part="assistant-client-id">
      <InstallationCopyField
        :label="t('aiAssistants.manual.clientId')"
        :value="config.clientId"
      />
    </div>
    <p class="manual__label">
      {{ t('aiAssistants.manual.config', { file: config.file }) }}
    </p>
    <pre
      class="manual__snippet"
      data-part="assistant-config-snippet"
    >{{ config.snippet }}</pre>
    <div class="manual__actions">
      <UiButton
        variant="secondary"
        data-part="assistant-config-copy"
        :aria-label="t('installation.copy.of', { label: config.file })"
        @click="copy"
      >
        {{ t('installation.copy.action') }}
      </UiButton>
      <span
        v-if="copied"
        role="status"
        data-part="assistant-config-copied"
      >{{ t('installation.copy.done') }}</span>
      <span
        v-if="failed"
        role="alert"
        data-part="assistant-config-copy-failed"
      >{{ t('installation.copy.failed') }}</span>
    </div>
    <p
      class="manual__note"
      data-part="assistant-config-note"
    >
      {{ t(`aiAssistants.manual.note.${client}`) }}
    </p>
  </div>
</template>

<style scoped>
.manual {
  display: grid;
  gap: var(--space-2);
  width: 100%;
}

.manual__label {
  margin: 0;
  font-weight: 700;
}

.manual__snippet {
  margin: 0;
  padding: var(--space-2);
  overflow-x: auto;
  font-family: var(--font-mono, monospace);
  font-size: var(--text-sm);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.manual__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}

.manual__note {
  margin: 0;
  color: var(--color-ink-muted);
}
</style>
