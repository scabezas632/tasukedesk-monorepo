<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { CustomFieldUnification, CustomFieldUnificationCandidate, CustomFieldUnifications, OrganizationCustomField } from '@tasuke/sdk';
import { anyUnificationRunning, unificationFailureKey, unificationProgressOf, unificationReasonKey } from '../../utils/organization-field-unification';
import type { ProductChoice } from '../../utils/platform-admin';
import { problemCode } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import ConfigDialog from '../config/ConfigDialog.vue';

/**
 * ADR-0120 §5 «Unificar», §12: the products that already have their own field with the key of this organization field, each with how many of its tickets hold a value
 * (how many, never which) and, in words, whether it can be unified. Unifying asks first, saying what happens and what stays read only meanwhile; a background task
 * does it, whose progress the dialog follows, asking again every `pollMs` while one runs (a failed read is said and asked again, waiting twice as long after each
 * failure, up to `maxPollMs`). A unification that failed is said with its reason in words, and can be tried again through the same confirmation while its field
 * is offered. The page reads its fields again (`unified`) whenever a unification is seen ended (done or failed), and when the dialog closes while one runs. The
 * API decides; its refusals are said in words.
 */
const props = withDefaults(
  defineProps<{
    field: OrganizationCustomField | undefined;
    products: readonly ProductChoice[];
    load: (fieldId: string) => Promise<CustomFieldUnifications>;
    unify: (fieldId: string, productId: string, localFieldId: string) => Promise<CustomFieldUnification>;
    pollMs?: number;
    maxPollMs?: number;
  }>(),
  { pollMs: 3000, maxPollMs: 60_000 },
);
const emit = defineEmits<{ close: []; unified: [] }>();
const { t } = useI18n();

const view = ref<CustomFieldUnifications>();
const confirming = ref<CustomFieldUnificationCandidate>();
const busy = ref(false);
const error = ref<string>();
let timer: ReturnType<typeof setTimeout> | undefined;
/** The field whose answers the dialog waits for: another field, or closing, starts over and drops a late answer. */
let generation = 0;
/** Reads that failed in a row while a unification runs: each one doubles the wait before the next. */
let failures = 0;
/** The unifications already seen ended (done or failed), so the page is told once for each. */
let seenEnded = new Set<string>();

const stopPolling = (): void => {
  if (timer !== undefined) clearTimeout(timer);
  timer = undefined;
};
const pollLater = (mine: number): void => {
  stopPolling();
  timer = setTimeout(() => void refresh(mine), Math.min(props.pollMs * 2 ** failures, props.maxPollMs));
};

async function refresh(mine: number): Promise<void> {
  const field = props.field;
  if (field === undefined) return;
  try {
    const answer = await props.load(field.id);
    if (mine !== generation) return;
    failures = 0;
    error.value = undefined;
    view.value = answer;
    const ended = answer.unifications.filter((u) => u.status !== 'RUNNING').map((u) => u.id);
    if (ended.some((id) => !seenEnded.has(id))) emit('unified'); // the fields of the page changed (the first answer included)
    seenEnded = new Set(ended);
    stopPolling();
    if (anyUnificationRunning(answer)) pollLater(mine);
  } catch (failure) {
    if (mine !== generation) return;
    error.value = problemCode(failure);
    // While one runs, keep following it: a failed read is asked again later, waiting longer each time.
    if (view.value !== undefined && anyUnificationRunning(view.value)) {
      failures += 1;
      pollLater(mine);
    }
  }
}

/** Closing while a unification runs: the page reads its fields again, since the dialog no longer tells it when it ends. */
function leave(): void {
  if (view.value !== undefined && anyUnificationRunning(view.value)) emit('unified');
  emit('close');
}

watch(
  () => props.field?.id,
  (id) => {
    generation += 1;
    stopPolling();
    view.value = undefined;
    confirming.value = undefined;
    busy.value = false;
    error.value = undefined;
    failures = 0;
    seenEnded = new Set();
    if (id !== undefined) void refresh(generation);
  },
  { immediate: true },
);
onBeforeUnmount(() => {
  generation += 1;
  stopPolling();
});

const nameOf = (productId: string): string =>
  view.value?.candidates.find((c) => c.productId === productId)?.name ?? props.products.find((p) => p.id === productId)?.name ?? t('organizationFields.unify.unknownProduct');
const progressText = (u: CustomFieldUnification): string => {
  const progress = unificationProgressOf(u);
  return progress === null ? '' : `${nameOf(u.productId)}: ${t(progress.key, progress.params)}`;
};
const failureText = (u: CustomFieldUnification): string =>
  `${nameOf(u.productId)}: ${t('organizationFields.unify.failed')} ${u.failureReason === null ? '' : t(unificationFailureKey(u.failureReason))}`.trim();
/** The candidate a failed unification can be tried again with: its field offered and eligible now, and no newer unification of that field (newest first). */
const retryOf = (u: CustomFieldUnification): CustomFieldUnificationCandidate | undefined => {
  if (u.status !== 'FAILED' || view.value === undefined) return undefined;
  if (view.value.unifications.find((other) => other.localFieldId === u.localFieldId)?.id !== u.id) return undefined;
  return view.value.candidates.find((c) => c.localFieldId === u.localFieldId && c.eligible);
};
const title = computed(() =>
  confirming.value === undefined ? t('organizationFields.unify.title', { name: props.field?.label ?? '' }) : t('organizationFields.unify.confirmTitle', { product: confirming.value.name }),
);

function start(candidate: CustomFieldUnificationCandidate): void {
  error.value = undefined;
  confirming.value = candidate;
}

async function submit(): Promise<void> {
  const field = props.field;
  const candidate = confirming.value;
  if (field === undefined || candidate === undefined) {
    leave();
    return;
  }
  const mine = generation;
  busy.value = true;
  error.value = undefined;
  try {
    await props.unify(field.id, candidate.productId, candidate.localFieldId);
    if (mine !== generation) return;
    confirming.value = undefined;
    await refresh(mine);
  } catch (failure) {
    if (mine === generation) error.value = problemCode(failure);
  } finally {
    if (mine === generation) busy.value = false;
  }
}

function close(): void {
  if (confirming.value !== undefined) {
    confirming.value = undefined;
    error.value = undefined;
    return;
  }
  leave();
}
</script>

<template>
  <ConfigDialog
    :open="field !== undefined"
    :title="title"
    :submit-label="confirming === undefined ? t('organizationFields.unify.close') : t('organizationFields.unify.submit')"
    :busy="busy"
    :error="error"
    @submit="submit"
    @close="close"
  >
    <div
      v-if="confirming !== undefined"
      class="unify__confirm"
      data-part="unify-confirm"
    >
      <p>{{ t('organizationFields.unify.confirmText', { count: confirming.tickets, product: confirming.name }) }}</p>
      <p>{{ t('organizationFields.unify.confirmReadOnly', { product: confirming.name }) }}</p>
    </div>
    <template v-else>
      <p class="unify__hint">
        {{ t('organizationFields.unify.hint', { key: field?.key ?? '' }) }}
      </p>
      <p
        v-if="view === undefined"
        class="unify__hint"
        role="status"
      >
        {{ t('organizationFields.unify.loading') }}
      </p>
      <template v-else>
        <ul
          v-if="view.unifications.length > 0"
          class="unify__list"
          role="status"
        >
          <li
            v-for="u in view.unifications"
            :key="u.id"
            data-part="unify-progress"
            :data-status="u.status"
          >
            <template v-if="u.status === 'FAILED'">
              <span data-part="unify-failed">{{ failureText(u) }}</span>
              <UiButton
                v-if="retryOf(u) !== undefined"
                variant="quiet"
                data-part="unify-retry"
                @click="start(retryOf(u)!)"
              >
                {{ t('organizationFields.unify.retry') }}
              </UiButton>
            </template>
            <template v-else>
              {{ progressText(u) }}
            </template>
          </li>
        </ul>
        <p
          v-if="view.candidates.length === 0 && view.unifications.length === 0"
          class="unify__hint"
          data-part="unify-none"
        >
          {{ t('organizationFields.unify.none', { key: field?.key ?? '' }) }}
        </p>
        <ul
          v-if="view.candidates.length > 0"
          class="unify__list"
        >
          <li
            v-for="candidate in view.candidates"
            :key="candidate.localFieldId"
            class="unify__candidate"
            data-part="unify-candidate"
          >
            <span
              class="unify__product"
              data-part="unify-product"
            >{{ candidate.name }}</span>
            <span
              class="unify__hint"
              data-part="unify-tickets"
            >{{ t('organizationFields.unify.tickets', { count: candidate.tickets }) }}</span>
            <UiButton
              v-if="candidate.eligible"
              variant="quiet"
              data-part="unify-start"
              @click="start(candidate)"
            >
              {{ t('organizationFields.unify.submit') }}
            </UiButton>
            <span
              v-else-if="candidate.reason !== undefined"
              class="unify__hint"
              data-part="unify-reason"
            >{{ t(unificationReasonKey(candidate.reason)) }}</span>
          </li>
        </ul>
      </template>
    </template>
  </ConfigDialog>
</template>

<style scoped>
.unify__hint {
  margin: 0;
  color: var(--color-ink-muted);
  font-size: var(--text-sm);
}

.unify__confirm {
  display: grid;
  gap: var(--space-2);
}

.unify__list {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.unify__candidate {
  display: grid;
  gap: var(--space-1);
}

.unify__product {
  font-weight: 600;
}
</style>
