<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { InternalRequestTarget, OpenInternalRequestRequest } from '@tasuke/sdk';
import { targetTopicChoices } from '../../utils/internal-requests';
import type { MoveNoteChoice } from '../../utils/ticket-move';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import UiState from '../ui/UiState.vue';
import NoteCopyChoices from '../tickets/NoteCopyChoices.vue';

/**
 * «Abrir solicitud a otro producto» (ADR-0110 §2): the agent chooses a product that receives internal requests (`targets`, read when the dialog opens), maybe one of its active topics,
 * writes the subject and the description, and checks the internal notes to copy (`notes`, none checked when it opens), with the warning of a move. It says what the other product
 * receives (ADR-0125 §1): the public conversation of this ticket, the checked notes and their files, and what is written here, never the customer's address or phone. It only
 * asks: the parent sends the request, and when the API refuses its code is said here, with what was typed kept.
 */
const props = withDefaults(
  defineProps<{ open: boolean; number: string; targets: readonly InternalRequestTarget[]; status: 'loading' | 'ready' | 'error'; notes?: readonly MoveNoteChoice[]; busy?: boolean; error?: string }>(),
  { notes: () => [], busy: false, error: undefined },
);
const emit = defineEmits<{ submit: [request: OpenInternalRequestRequest]; close: []; retry: [] }>();
const { t } = useI18n();

const productId = ref('');
const topicId = ref('');
const subject = ref('');
const description = ref('');
const copied = ref<string[]>([]);
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    productId.value = '';
    topicId.value = '';
    subject.value = '';
    description.value = '';
    copied.value = [];
  },
  { immediate: true },
);
/** A single product is chosen for the agent; the topic always starts empty, since it belongs to the product. */
watch(
  () => props.targets,
  (targets) => {
    if (productId.value === '' && targets.length === 1) productId.value = targets[0]?.id ?? '';
  },
  { immediate: true },
);
watch(productId, () => (topicId.value = ''));

const target = computed(() => props.targets.find((candidate) => candidate.id === productId.value));
const productOptions = computed(() => props.targets.map((candidate) => ({ value: candidate.id, label: candidate.name })));
const topicOptions = computed(() => (target.value === undefined ? [] : [{ value: '', label: t('internalRequests.open.noTopic') }, ...targetTopicChoices(target.value, t('common.pathSeparator'))]));
const complete = computed(() => target.value !== undefined && subject.value.trim() !== '' && description.value.trim() !== '');

function submit(): void {
  if (!complete.value) return;
  // The notes in the order of the ticket, whatever order they were checked in.
  const noteIds = props.notes.filter((note) => copied.value.includes(note.id)).map((note) => note.id);
  emit('submit', {
    targetProductId: productId.value,
    subject: subject.value.trim(),
    description: description.value.trim(),
    ...(topicId.value === '' ? {} : { topicId: topicId.value }),
    ...(noteIds.length === 0 ? {} : { noteIds }),
  });
}
</script>

<template>
  <ConfigDialog
    :open="open"
    :title="t('internalRequests.open.title')"
    :submit-label="t('internalRequests.open.submit')"
    :busy="busy"
    :disabled="!complete"
    :error="error"
    @submit="submit"
    @close="emit('close')"
  >
    <UiState
      v-if="status === 'loading'"
      kind="loading"
      :title="t('internalRequests.open.loading')"
    />
    <UiState
      v-else-if="status === 'error'"
      kind="error"
      code="UNKNOWN"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          @click="emit('retry')"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <p
      v-else-if="targets.length === 0"
      data-part="no-targets"
    >
      {{ t('internalRequests.open.noTargets') }}
    </p>
    <template v-else>
      <div class="open-request__field">
        <UiSelect
          id="internal-request-product"
          v-model="productId"
          :label="t('internalRequests.open.product')"
          :options="productOptions"
          :placeholder="t('internalRequests.open.chooseProduct')"
          described-by="internal-request-product-help"
        />
        <p
          id="internal-request-product-help"
          class="open-request__help"
        >
          {{ t('internalRequests.open.productHelp') }}
        </p>
      </div>
      <UiSelect
        v-if="target && target.topics.length > 0"
        id="internal-request-topic"
        v-model="topicId"
        :label="t('internalRequests.open.topic')"
        :options="topicOptions"
      />
      <UiInput
        v-model="subject"
        :label="t('internalRequests.open.subject')"
        :maxlength="200"
        required
      />
      <UiInput
        v-model="description"
        :label="t('internalRequests.open.description')"
        :rows="5"
        :maxlength="20000"
        multiline
        required
      />
      <NoteCopyChoices
        v-model="copied"
        :notes="notes"
      />
      <UiNotice
        v-if="target"
        tone="info"
        data-part="internal-request-scope"
      >
        {{ t('internalRequests.open.scope', { product: target.name, number }) }}
      </UiNotice>
    </template>
  </ConfigDialog>
</template>

<style scoped>
.open-request__field {
  display: grid;
  gap: var(--space-1);
}

.open-request__help {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
