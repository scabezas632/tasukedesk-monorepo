<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { SplitTicketRequest } from '@tasuke/sdk';
import { targetTopicChoices } from '../../utils/internal-requests';
import { moveErrorKey } from '../../utils/ticket-move';
import type { MoveDestination } from '../../utils/ticket-move';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';

/**
 * «Dividir» on a customer message (ADR-0035 section 5, ADR-0095 section 10): the message is copied as the first message of a new ticket of the same contact. By default the new
 * ticket opens in this product, the split of always, which asks for nothing more (`submit` with no request). With `chooseProduct` (the owner help desk) the agent may choose
 * another product instead, maybe one of its active topics, and must write the reason, an internal note on both tickets. The list of products is read by the parent; while it is
 * loading or could not be read, the split into this product is still there. It only asks: when the API refuses, its words are said here, with what was typed kept.
 */
const props = withDefaults(
  defineProps<{
    open: boolean;
    chooseProduct: boolean;
    destinations: readonly MoveDestination[];
    status: 'loading' | 'ready' | 'error';
    busy?: boolean;
    refusal?: { code: string; reason?: string };
    /** ADR-0116 §13: the ticket entered through a portal, so the other products are the ones of that portal only; the dialog says so, never naming it. */
    groupRestricted?: boolean;
  }>(),
  { busy: false, refusal: undefined, groupRestricted: false },
);
const emit = defineEmits<{ submit: [request: SplitTicketRequest | undefined]; close: []; retry: [] }>();
const { t, te } = useI18n();
/** Why the API refused the split: by its reason when it is `TICKET_NOT_MOVABLE` (ADR-0095 section 10, the destination's mailbox), by its code otherwise. */
const refusalText = computed(() => (props.refusal === undefined ? undefined : t(moveErrorKey(props.refusal.code, props.refusal.reason, (key) => te(key)))));

/** `''` is this product. */
const productId = ref('');
const topicId = ref('');
const reason = ref('');
watch(
  () => props.open,
  (open) => {
    if (!open) return;
    productId.value = '';
    topicId.value = '';
    reason.value = '';
  },
  { immediate: true },
);
watch(productId, () => (topicId.value = ''));

const offered = computed(() => props.chooseProduct && props.status === 'ready' && props.destinations.length > 0);
const destination = computed(() => (offered.value ? props.destinations.find((candidate) => candidate.id === productId.value) : undefined));
const productOptions = computed(() => [{ value: '', label: t('tickets.split.thisProduct') }, ...props.destinations.map((candidate) => ({ value: candidate.id, label: candidate.name }))]);
const topicOptions = computed(() => (destination.value === undefined ? [] : [{ value: '', label: t('tickets.move.noTopic') }, ...targetTopicChoices(destination.value, t('common.pathSeparator'))]));
const complete = computed(() => destination.value === undefined || reason.value.trim() !== '');

function submit(): void {
  if (props.busy || !complete.value) return;
  const target = destination.value;
  emit('submit', target === undefined ? undefined : { productId: target.id, reason: reason.value.trim(), ...(topicId.value === '' ? {} : { topicId: topicId.value }) });
}
</script>

<template>
  <UiDialog
    :open="open"
    :title="t('tickets.message.splitTitle')"
    @close="emit('close')"
  >
    <div class="split">
      <p class="split__text">
        {{ t('tickets.message.splitText') }}
      </p>
      <template v-if="chooseProduct">
        <p
          v-if="status === 'loading'"
          class="split__help"
          data-part="split-loading"
        >
          {{ t('tickets.move.loading') }}
        </p>
        <UiNotice
          v-else-if="status === 'error'"
          tone="error"
        >
          {{ t('tickets.split.productsFailed') }}
          <UiButton
            variant="link"
            data-part="split-retry"
            @click="emit('retry')"
          >
            {{ t('common.retry') }}
          </UiButton>
        </UiNotice>
        <template v-else-if="offered">
          <p
            v-if="groupRestricted"
            class="split__help"
            data-part="split-group-note"
          >
            {{ t('tickets.move.groupNote') }}
          </p>
          <UiSelect
            id="split-product"
            v-model="productId"
            :label="t('tickets.split.product')"
            :options="productOptions"
          />
          <template v-if="destination">
            <p
              class="split__help"
              data-part="split-other-product"
            >
              {{ t('tickets.split.otherProductHelp') }}
            </p>
            <UiSelect
              v-if="destination.topics.length > 0"
              id="split-topic"
              v-model="topicId"
              :label="t('tickets.move.topic')"
              :options="topicOptions"
            />
            <UiInput
              v-model="reason"
              data-part="split-reason"
              :label="t('tickets.move.reason')"
              :hint="t('tickets.move.reasonHelp')"
              :rows="3"
              :maxlength="2000"
              multiline
              required
            />
          </template>
        </template>
      </template>
      <UiNotice
        v-if="refusalText !== undefined"
        tone="error"
        data-part="split-error"
      >
        {{ refusalText }}
      </UiNotice>
    </div>
    <template #footer>
      <UiButton
        variant="quiet"
        @click="emit('close')"
      >
        {{ t('common.cancel') }}
      </UiButton>
      <UiButton
        data-part="confirm-split"
        :busy="busy"
        :disabled="!complete"
        @click="submit"
      >
        {{ t('tickets.message.splitConfirm') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.split {
  display: grid;
  gap: var(--space-2);
}

.split__text {
  margin: 0;
}

.split__help {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}
</style>
