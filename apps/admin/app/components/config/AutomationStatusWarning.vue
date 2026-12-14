<script setup lang="ts">
import type { StatusDoubt } from '../../utils/automation-status-check';
import ConfigDialog from './ConfigDialog.vue';

/**
 * The warning before saving or turning on a rule whose status action would change no ticket with the current flow (ADR-0144 §4), with the reason and what to do,
 * or that this could not be checked. It never blocks: the submit button goes on anyway. `doubt` stays while the dialog closes, so its words do not change on the way out.
 */
defineProps<{ open: boolean; doubt: StatusDoubt | undefined; submitLabel: string }>();
const emit = defineEmits<{ proceed: []; close: [] }>();
const { t, te } = useI18n();
/** A reason this panel does not know yet keeps the general words alone. */
const known = (part: 'reason' | 'suggestion', doubt: StatusDoubt): string | undefined => {
  const key = `config.automations.statusWarning.${part}.${doubt}`;
  return te(key) ? t(key) : undefined;
};
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t(doubt === 'CHECK_FAILED' ? 'config.automations.statusWarning.failedTitle' : 'config.automations.statusWarning.title')"
    :submit-label="submitLabel"
    @submit="emit('proceed')"
    @close="emit('close')"
  >
    <div
      class="status-warning"
      data-part="status-warning"
      :data-doubt="doubt"
    >
      <p v-if="doubt === 'CHECK_FAILED'">
        {{ t('config.automations.statusWarning.failedText') }}
      </p>
      <template v-else-if="doubt !== undefined">
        <p>{{ t('config.automations.statusWarning.text') }}</p>
        <p v-if="known('reason', doubt)">
          {{ known('reason', doubt) }}
        </p>
        <p
          v-if="known('suggestion', doubt)"
          class="cfg-strong"
        >
          {{ known('suggestion', doubt) }}
        </p>
      </template>
    </div>
  </ConfigDialog>
</template>

<style scoped>
.status-warning {
  display: grid;
  gap: var(--space-2);
}
.status-warning p {
  margin: 0;
}
</style>
