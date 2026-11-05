<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { AttachmentRetention, AttachmentRetentionPreview, AttachmentRetentionStartsFrom, ConfigureAttachmentRetentionRequest } from '@tasuke/sdk';
import ConfigCard from '../config/ConfigCard.vue';
import ConfigFirstUse from '../config/ConfigFirstUse.vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiInput from '../ui/UiInput.vue';
import { asksConfirmation, parseRetentionDays, RETENTION_DAYS, RETENTION_STARTS } from '../../utils/attachment-retention';
import { formatBytes } from '../../utils/attachments';
import { formatDate } from '../../utils/format';
import { problemCode, problemMessageKey } from '../../utils/problem';

/**
 * ADR-0072 §5, §6, §10, «Conservar los adjuntos» (presentational): the organization's attachment retention, the defaults while it was never saved (and then
 * nothing is deleted: the card says so with what the defaults would expire). Saving first counts what the new values would delete at the next run
 * (`previewOf`, the page's call to the BFF) and asks for confirmation with that number before the first save and whenever it deletes something; the page saves
 * the emitted values (TENANT_ADMIN only: the API decides) and reads them again. Without `editable` (a PRODUCT_ADMIN) it shows the policy and offers nothing.
 */
type Terms = Pick<ConfigureAttachmentRetentionRequest, 'days' | 'startsFrom'>;
const props = withDefaults(
  defineProps<{
    retention: AttachmentRetention;
    /** What the values in force would expire now; the page reads it only while the policy was never saved. */
    currentPreview?: AttachmentRetentionPreview | null;
    editable: boolean;
    previewOf: (terms: Terms) => Promise<AttachmentRetentionPreview>;
    busy?: boolean;
  }>(),
  { currentPreview: null, busy: false },
);
const emit = defineEmits<{ save: [value: ConfigureAttachmentRetentionRequest] }>();
const { t, te, locale } = useI18n();
const groupName = `retention-start-${useId()}`;

const daysText = ref('');
const startsFrom = ref<AttachmentRetentionStartsFrom>('TICKET_RESOLVED');
const load = (retention: AttachmentRetention): void => {
  daysText.value = String(retention.days);
  startsFrom.value = retention.startsFrom;
};
watch(() => props.retention, load, { immediate: true });

/** Never saved: the card shows its first use, and the form appears once the administrator starts (prefilled with the defaults, still unsaved). */
const started = ref(false);
const showForm = computed(() => props.editable && (props.retention.configured || started.value));

const submitted = ref(false);
const days = computed(() => parseRetentionDays(daysText.value));
const daysError = computed(() => (submitted.value && days.value === undefined ? t('retention.days.invalid', RETENTION_DAYS) : undefined));

const size = (bytes: number): string => formatBytes(bytes, locale.value);
const summary = computed(() => t('retention.summary', { days: props.retention.days, start: t(`retention.summaryStart.${props.retention.startsFrom}`) }));

const counting = ref(false);
const failure = ref<string>();
/** The values and the count the dialog asks about; `undefined` while it is closed. */
const pending = ref<{ terms: Terms; preview: AttachmentRetentionPreview }>();

async function review(): Promise<void> {
  submitted.value = true;
  failure.value = undefined;
  if (days.value === undefined) return;
  const terms: Terms = { days: days.value, startsFrom: startsFrom.value };
  counting.value = true;
  try {
    const preview = await props.previewOf(terms);
    if (asksConfirmation(props.retention, preview)) pending.value = { terms, preview };
    else emit('save', { ...terms, confirmedCount: preview.count });
  } catch (error) {
    failure.value = t(problemMessageKey(problemCode(error), (key) => te(key)));
  } finally {
    counting.value = false;
  }
}
function cancel(): void {
  pending.value = undefined;
}
function confirm(): void {
  if (pending.value === undefined) return;
  const { terms, preview } = pending.value;
  pending.value = undefined;
  emit('save', { ...terms, confirmedCount: preview.count });
}
</script>

<template>
  <ConfigCard
    :title="t('retention.card.title')"
    :purpose="t('retention.card.purpose')"
    :state="retention.configured ? 'configured' : 'off'"
  >
    <div
      class="retention"
      data-part="attachment-retention"
    >
      <p
        class="retention__summary"
        data-part="retention-summary"
      >
        {{ summary }}
      </p>
      <p
        v-if="retention.configuredAt"
        class="retention__hint"
      >
        {{ t('retention.configuredAt', { date: formatDate(retention.configuredAt, locale) }) }}
      </p>

      <ConfigFirstUse
        v-if="!retention.configured && !showForm"
        :text="t('retention.notConfigured')"
        data-part="retention-not-configured"
      >
        <p
          v-if="currentPreview"
          data-part="retention-default-preview"
        >
          {{ t('retention.defaultPreview', { count: currentPreview.count, size: size(currentPreview.bytes) }, currentPreview.count) }}
        </p>
        <p
          v-if="currentPreview?.signatureFiles?.count"
          data-part="retention-default-signature-files"
        >
          {{ t('retention.signatureFiles', { count: currentPreview.signatureFiles.count }, currentPreview.signatureFiles.count) }}
        </p>
        <UiButton
          v-if="editable"
          variant="secondary"
          data-part="retention-start"
          @click="started = true"
        >
          {{ t('retention.start') }}
        </UiButton>
      </ConfigFirstUse>

      <form
        v-if="showForm"
        class="retention__form"
        data-part="retention-form"
        novalidate
        @submit.prevent="review"
      >
        <UiInput
          v-model="daysText"
          :label="t('retention.days.label')"
          :hint="t('retention.days.hint', RETENTION_DAYS)"
          :error="daysError"
          type="number"
          data-part="retention-days"
        />
        <fieldset class="retention__group">
          <legend class="retention__legend">
            {{ t('retention.startsFrom.legend') }}
          </legend>
          <label
            v-for="option in RETENTION_STARTS"
            :key="option"
            class="retention__option"
            :data-part="`retention-from-${option}`"
          >
            <input
              v-model="startsFrom"
              type="radio"
              :name="groupName"
              :value="option"
            >
            <span class="retention__option-text">
              <strong>{{ t(`retention.startsFrom.${option}.label`) }}</strong>
              <span class="retention__hint">{{ t(`retention.startsFrom.${option}.hint`) }}</span>
            </span>
          </label>
        </fieldset>
        <div class="retention__actions cfg-card__foot">
          <p
            v-if="failure"
            class="retention__error"
            role="alert"
            data-part="retention-error"
          >
            {{ failure }}
          </p>
          <UiButton
            type="submit"
            data-part="retention-save"
            :busy="counting || busy"
          >
            {{ t('retention.save') }}
          </UiButton>
        </div>
      </form>

      <p
        v-if="!editable"
        class="retention__hint"
        data-part="retention-read-only"
      >
        {{ t('retention.readOnly') }}
      </p>
      <ul
        class="retention__notes"
        data-part="retention-notes"
      >
        <li>{{ t('retention.notes.longer') }}</li>
        <li>{{ t('retention.notes.versioning') }}</li>
      </ul>
    </div>

    <UiDialog
      v-if="editable"
      :open="pending !== undefined"
      :title="t('retention.confirm.title')"
      @close="cancel"
    >
      <p
        v-if="pending"
        data-part="retention-confirm"
      >
        {{ t('retention.confirm.text', { count: pending.preview.count, size: size(pending.preview.bytes) }, pending.preview.count) }}
      </p>
      <p
        v-if="pending?.preview.signatureFiles?.count"
        data-part="retention-confirm-signature-files"
      >
        {{ t('retention.signatureFiles', { count: pending.preview.signatureFiles.count }, pending.preview.signatureFiles.count) }}
      </p>
      <template #footer>
        <UiButton
          variant="secondary"
          data-part="retention-confirm-cancel"
          @click="cancel"
        >
          {{ t('common.cancel') }}
        </UiButton>
        <UiButton
          data-part="retention-confirm-save"
          @click="confirm"
        >
          {{ t('retention.confirm.submit') }}
        </UiButton>
      </template>
    </UiDialog>
  </ConfigCard>
</template>

<style scoped>
.retention {
  display: grid;
  gap: var(--space-3);
}

.retention__summary {
  font-weight: 700;
}

.retention__hint,
.retention__notes {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.retention__form {
  display: grid;
  gap: var(--space-4);
  --config-card-measure: 40rem;
}

.retention__group {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  border: 0;
}

.retention__legend {
  margin-bottom: var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}

.retention__option {
  display: flex;
  gap: var(--space-2);
  align-items: flex-start;
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.retention__option-text {
  display: grid;
  gap: var(--space-1);
}

.retention__actions {
  display: grid;
  justify-items: start;
  gap: var(--space-2);
}

.retention__error {
  font-weight: 600;
}

.retention__notes {
  display: grid;
  gap: var(--space-1);
  margin: 0;
  padding-inline-start: var(--space-4);
}
</style>
