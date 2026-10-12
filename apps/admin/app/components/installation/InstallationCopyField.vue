<script setup lang="ts">
import { ref } from 'vue';
import UiButton from '../ui/UiButton.vue';

/**
 * An address to copy exactly into an OAuth client (ADR-0052 §2): read-only and selectable, with a button that copies it and says whether it did. A browser that refuses the
 * clipboard leaves the text there to copy by hand.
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
  <div class="copy">
    <input
      class="copy__value"
      :value="value"
      :aria-label="label"
      readonly
      @focus="($event.target as HTMLInputElement).select()"
    >
    <UiButton
      variant="secondary"
      data-part="copy"
      :aria-label="t('installation.copy.of', { label })"
      @click="copy"
    >
      {{ t('installation.copy.action') }}
    </UiButton>
    <span
      v-if="copied"
      class="copy__note"
      role="status"
      data-part="copied"
    >{{ t('installation.copy.done') }}</span>
    <span
      v-if="failed"
      class="copy__note"
      role="alert"
      data-part="copy-failed"
    >{{ t('installation.copy.failed') }}</span>
  </div>
</template>

<style scoped>
.copy {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.copy__value {
  flex: 1 1 18rem;
  min-width: 0;
  min-height: var(--control-height);
  padding: 0 var(--space-2);
  font-family: var(--font-mono, monospace);
  font-size: var(--text-sm);
  color: var(--color-ink);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}

.copy__note {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
