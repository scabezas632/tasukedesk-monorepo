<script setup lang="ts">
import { ref } from 'vue';
import UiButton from '../../ui/UiButton.vue';

/**
 * A text of several lines to copy whole (`InstallationCopyField` holds one line). Its lines are never cut, because their indentation has a meaning: a longer one is read by scrolling the block,
 * with the keyboard too. A browser that refuses the clipboard leaves it to select by hand.
 */
const props = defineProps<{ label: string; value: string }>();
const { t } = useI18n();
const copied = ref(false);
const failed = ref(false);

async function copy(): Promise<void> {
  try {
    await navigator.clipboard.writeText(props.value);
    copied.value = true;
    failed.value = false;
  } catch {
    failed.value = true;
    copied.value = false;
  }
}
</script>

<template>
  <div class="block">
    <div class="block__head">
      <span class="block__label">{{ label }}</span>
      <span
        v-if="copied"
        class="block__note"
        role="status"
      >{{ t('installation.copy.done') }}</span>
      <span
        v-if="failed"
        class="block__note"
        role="alert"
      >{{ t('installation.copy.failed') }}</span>
      <UiButton
        variant="secondary"
        data-part="copy-block"
        :aria-label="t('installation.copy.of', { label })"
        @click="copy"
      >
        {{ t('installation.copy.action') }}
      </UiButton>
    </div>
    <div
      class="block__text"
      data-part="block-text"
      role="group"
      tabindex="0"
      :aria-label="label"
    ><pre>{{ value }}</pre></div>
  </div>
</template>

<style scoped>
.block {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.block__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: var(--space-2);
}

.block__label {
  flex: 1;
  font-size: var(--text-sm);
  font-weight: 600;
}

.block__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.block__text {
  padding: var(--space-3);
  overflow-x: auto;
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-sm);
}

.block__text pre {
  margin: 0;
  font-family: var(--font-mono);
  font-size: var(--text-sm);
  white-space: pre;
}
</style>
