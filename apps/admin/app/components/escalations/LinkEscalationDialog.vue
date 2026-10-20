<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';

/**
 * «Vincular a una derivación abierta» (ADR-0066 §7): the help desk chooses one of its open escalations the ticket can join. It only asks: the parent reads the choices and sends the
 * request; a refusal is said here in words (`errorKey`, a key of the catalog: the reason why the ticket cannot be linked, when the API gives one), with the choice kept.
 */
const props = withDefaults(
  defineProps<{
    open: boolean;
    status: 'loading' | 'ready' | 'error';
    options: ReadonlyArray<{ value: string; label: string }>;
    /** How many escalations were read when the reading stopped before the last page: only those are offered. */
    truncatedAt?: number;
    busy?: boolean;
    errorKey?: string;
  }>(),
  { truncatedAt: undefined, busy: false, errorKey: undefined },
);
const emit = defineEmits<{ submit: [escalationId: string]; close: [] }>();
const { t } = useI18n();

const escalationId = ref('');
watch(
  () => [props.open, props.options] as const,
  ([open, options]) => {
    if (!open) return;
    if (!options.some((option) => option.value === escalationId.value)) escalationId.value = options.length === 1 ? (options[0]?.value ?? '') : '';
  },
  { immediate: true },
);

const complete = computed(() => props.status === 'ready' && escalationId.value !== '');

function submit(): void {
  if (complete.value) emit('submit', escalationId.value);
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('escalations.link.title')"
    :submit-label="t('escalations.link.submit')"
    :busy="busy"
    :disabled="!complete"
    @submit="submit"
    @close="emit('close')"
  >
    <UiState
      v-if="status === 'loading'"
      kind="loading"
      :title="t('escalations.link.loading')"
    />
    <UiState
      v-else-if="status === 'error'"
      kind="error"
    />
    <p
      v-else-if="options.length === 0"
      data-part="no-candidates"
    >
      {{ t('escalations.link.none') }}
    </p>
    <template v-else>
      <UiSelect
        id="link-escalation"
        v-model="escalationId"
        :label="t('escalations.link.escalation')"
        :options="options"
        :placeholder="t('escalations.link.choose')"
      />
      <p class="link-dialog__hint">
        {{ t('escalations.link.hint') }}
      </p>
      <p
        v-if="truncatedAt !== undefined"
        class="link-dialog__hint"
        data-part="link-truncated"
      >
        {{ t('escalations.link.truncated', { count: truncatedAt }) }}
      </p>
    </template>
    <p
      v-if="errorKey"
      class="link-dialog__error"
      role="alert"
      data-part="link-error"
    >
      {{ t(errorKey) }}
    </p>
  </ConfigDialog>
</template>

<style scoped>
.link-dialog__hint {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

/* A refusal: the red error ground and words, never color alone (as the configuration dialogs say theirs). */
.link-dialog__error {
  padding: var(--space-2) var(--space-3);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
  font-weight: 600;
}
</style>
