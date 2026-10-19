<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { formatDateTime } from '../../utils/format';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';

/**
 * Shows the link of a new agent invitation (ADR-0069 §10), the only time it exists in readable form: a field to select, a Copy button and when it expires. Leaving the dialog
 * drops it; a lost link is replaced by issuing another. The parent owns the link and drops it on `done`; nothing here keeps it.
 */
const props = defineProps<{ open: boolean; name: string; link: string | undefined; expiresAt: string | undefined }>();
const emit = defineEmits<{ done: [] }>();
const { t, locale } = useI18n();

const copied = ref(false);
const copyFailed = ref(false);
const expires = computed(() => (props.expiresAt === undefined ? '' : formatDateTime(props.expiresAt, locale.value)));

watch(
  () => props.open,
  (open) => {
    if (!open) return;
    copied.value = false;
    copyFailed.value = false;
  },
);

async function copy(): Promise<void> {
  if (props.link === undefined) return;
  try {
    await navigator.clipboard.writeText(props.link);
    copied.value = true;
    copyFailed.value = false;
  } catch {
    copyFailed.value = true;
    copied.value = false;
  }
}
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('platform.agents.invitationLink.title', { name })"
    data-part="invitation-link"
    @close="emit('done')"
  >
    <p>{{ t('platform.agents.invitationLink.warning') }}</p>
    <div class="link">
      <input
        class="link__field"
        type="text"
        readonly
        autocomplete="off"
        spellcheck="false"
        :aria-label="t('platform.agents.invitationLink.label', { name })"
        :value="link ?? ''"
        @focus="($event.target as HTMLInputElement).select()"
      >
      <UiButton
        variant="secondary"
        data-part="copy"
        @click="copy"
      >
        {{ t('platform.agents.invitationLink.copy') }}
      </UiButton>
    </div>
    <p data-part="invitation-expires">
      {{ t('platform.agents.invitationLink.expires', { date: expires }) }}
    </p>
    <p
      v-if="copied"
      role="status"
      data-part="copied"
    >
      {{ t('platform.agents.invitationLink.copied') }}
    </p>
    <p
      v-if="copyFailed"
      role="alert"
      data-part="copy-failed"
    >
      {{ t('platform.agents.invitationLink.copyFailed') }}
    </p>
    <template #footer>
      <UiButton
        data-part="done"
        @click="emit('done')"
      >
        {{ t('platform.agents.invitationLink.done') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.link {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin-block: var(--space-3);
}

.link__field {
  flex: 1 1 100%;
  min-width: 0;
  min-height: var(--tap);
  padding: 0 var(--space-3);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: var(--text-sm);
  color: var(--color-ink);
  background: var(--color-surface-sunken);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}
</style>
