<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import type { ConfigureSatisfactionSurveyRequest, SatisfactionLowRatingReason, SatisfactionScale, SatisfactionSurveySettings, SatisfactionSurveySettingsReportMinimumRole } from '@tasuke/sdk';
import { useDialogAction } from '../../composables/useDialogAction';
import type { SubmitAction } from '../../composables/useDialogAction';
import {
  MAX_ACTIVE_SATISFACTION_REASONS,
  MAX_SATISFACTION_SURVEY_CHARACTERS,
  MAX_SATISFACTION_SURVEY_DELAY_HOURS,
  MAX_SATISFACTION_SURVEY_EXCLUDED_IDS,
  MAX_SATISFACTION_SURVEY_FREQUENCY_CAP_DAYS,
  MIN_SATISFACTION_SURVEY_DELAY_HOURS,
  MIN_SATISFACTION_SURVEY_FREQUENCY_CAP_DAYS,
  previewSatisfactionSurvey,
  satisfactionSurveyDelayHoursValid,
  satisfactionSurveyFrequencyCapDaysValid,
  satisfactionSurveyMissingLink,
  satisfactionSurveyTooLong,
  SATISFACTION_SURVEY_FIELDS,
  unknownSatisfactionSurveyFields,
} from '../../utils/satisfaction-survey';
import type { SatisfactionSurveyField } from '../../utils/satisfaction-survey';
import ConfigCard from './ConfigCard.vue';
import ConfigFirstUse from './ConfigFirstUse.vue';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiMultiSelect from '../ui/UiMultiSelect.vue';
import UiSelect from '../ui/UiSelect.vue';

type Choice = { readonly value: string; readonly label: string };
const props = withDefaults(
  defineProps<{
    productId: string;
    productName: string;
    settings: SatisfactionSurveySettings;
    submit: SubmitAction;
    /** ADR-0086 §11: the companies of the registry and the topics of the product the exclusion list can name, already labelled. */
    companies?: readonly Choice[];
    topics?: readonly Choice[];
  }>(),
  { companies: () => [], topics: () => [] },
);
const { t, te } = useI18n();
const action = useDialogAction(props.submit);
const root = ref<HTMLElement>();

const enabled = ref(false);
const delayHours = ref(24);
const frequencyCapDays = ref(7);
const scale = ref<SatisfactionScale>('THUMBS');
const lowRatingBellEnabled = ref(true);
const lowRatingReasons = ref<SatisfactionLowRatingReason[]>([]);
const reportMinimumRole = ref<SatisfactionSurveySettingsReportMinimumRole>('PRODUCT_ADMIN');
const excludedCompanyIds = ref<string[]>([]);
const excludedTopicIds = ref<string[]>([]);
const template = ref('');

const load = (settings: SatisfactionSurveySettings): void => {
  enabled.value = settings.enabled;
  delayHours.value = settings.delayHours;
  frequencyCapDays.value = settings.frequencyCapDays;
  scale.value = settings.scale;
  lowRatingBellEnabled.value = settings.lowRatingBellEnabled;
  lowRatingReasons.value = settings.lowRatingReasons.map((r) => ({ ...r }));
  reportMinimumRole.value = settings.reportMinimumRole;
  excludedCompanyIds.value = [...settings.excludedCompanyIds];
  excludedTopicIds.value = [...settings.excludedTopicIds];
  template.value = settings.template ?? '';
};
watch(() => props.settings, load, { immediate: true });

const scaleOptions = computed(() =>
  (['THUMBS', 'ONE_TO_THREE', 'ONE_TO_FIVE'] as const).map((value) => ({ value, label: t(`config.satisfactionSurvey.scale.${value}`) })),
);

// ADR-0089 §3: who sees the CSAT report, from the least to the most privileged role.
const reportMinimumRoleOptions = computed(() =>
  // ADR-0121 §5: the read-only VIEWER may be chosen too, below the agent.
  (['VIEWER', 'AGENT', 'SUPERVISOR', 'PRODUCT_ADMIN'] as const).map((value) => ({ value, label: t(`config.satisfactionSurvey.reportMinimumRole.${value}`) })),
);

const unknown = computed(() => unknownSatisfactionSurveyFields(template.value));
const templateError = computed(() => {
  if (unknown.value.length > 0) return t('config.satisfactionSurvey.templateUnknown', { fields: unknown.value.join(', ') });
  if (satisfactionSurveyTooLong(template.value)) return t('config.satisfactionSurvey.templateTooLong', { max: MAX_SATISFACTION_SURVEY_CHARACTERS });
  if (enabled.value && template.value.trim() === '') return t('config.satisfactionSurvey.templateRequired');
  if (enabled.value && satisfactionSurveyMissingLink(template.value)) return t('config.satisfactionSurvey.templateLinkRequired');
  return undefined;
});

const delayHoursError = computed(() =>
  satisfactionSurveyDelayHoursValid(delayHours.value)
    ? undefined
    : t('config.satisfactionSurvey.delayHoursInvalid', { min: MIN_SATISFACTION_SURVEY_DELAY_HOURS, max: MAX_SATISFACTION_SURVEY_DELAY_HOURS }),
);
const frequencyCapDaysError = computed(() =>
  satisfactionSurveyFrequencyCapDaysValid(frequencyCapDays.value)
    ? undefined
    : t('config.satisfactionSurvey.frequencyCapDaysInvalid', { min: MIN_SATISFACTION_SURVEY_FREQUENCY_CAP_DAYS, max: MAX_SATISFACTION_SURVEY_FREQUENCY_CAP_DAYS }),
);
const saveDisabled = computed(() => templateError.value !== undefined || delayHoursError.value !== undefined || frequencyCapDaysError.value !== undefined);

function onDelayHoursInput(raw: string): void {
  delayHours.value = raw.trim() === '' ? Number.NaN : Number(raw);
}
function onFrequencyCapDaysInput(raw: string): void {
  frequencyCapDays.value = raw.trim() === '' ? Number.NaN : Number(raw);
}

const firstName = computed(() => t('config.satisfactionSurvey.sample.firstName'));
const preview = computed(() => {
  const text = template.value.trim();
  if (text === '') return '';
  return previewSatisfactionSurvey(text, {
    'ticket.number': t('config.replies.sample.ticket'),
    'product.name': props.productName,
    'contact.firstName': firstName.value,
    'survey.link': t('config.satisfactionSurvey.sample.link'),
  });
});

const FIELD_LABEL: Readonly<Record<SatisfactionSurveyField, string>> = {
  'ticket.number': 'ticketNumber',
  'product.name': 'productName',
  'contact.firstName': 'contactFirstName',
  'survey.link': 'surveyLink',
};

const started = ref(false);
const showEditor = computed(() => props.settings.enabled || started.value);

function useDefault(): void {
  template.value = props.settings.defaultTemplate;
}

async function start(): Promise<void> {
  if (template.value.trim() === '') template.value = props.settings.defaultTemplate;
  started.value = true;
  await nextTick();
  root.value?.querySelector<HTMLTextAreaElement>('[data-part="csat-template"] textarea')?.focus();
}

// ADR-0089 §2: a saved reason is archived, never removed (the CSAT report keeps naming it); only one added in this edit can be removed. The survey offers at most
// MAX_ACTIVE_SATISFACTION_REASONS at once, archived ones apart.
const storedReasonIds = computed(() => new Set(props.settings.lowRatingReasons.map((r) => r.id)));
const activeReasons = computed(() => lowRatingReasons.value.filter((r) => !r.archived));
const archivedReasons = computed(() => lowRatingReasons.value.filter((r) => r.archived));
const activeReasonsFull = computed(() => activeReasons.value.length >= MAX_ACTIVE_SATISFACTION_REASONS);

function addReason(): void {
  if (activeReasonsFull.value) return;
  lowRatingReasons.value = [...lowRatingReasons.value, { id: crypto.randomUUID(), text: '', archived: false }];
}

function removeReason(id: string): void {
  if (storedReasonIds.value.has(id)) return;
  lowRatingReasons.value = lowRatingReasons.value.filter((r) => r.id !== id);
}

function setArchived(id: string, archived: boolean): void {
  if (!archived && activeReasonsFull.value) return;
  lowRatingReasons.value = lowRatingReasons.value.map((r) => (r.id === id ? { ...r, archived } : r));
}

async function insert(field: SatisfactionSurveyField): Promise<void> {
  const area = root.value?.querySelector<HTMLTextAreaElement>('[data-part="csat-template"] textarea');
  const token = `{{${field}}}`;
  const start = area?.selectionStart ?? template.value.length;
  const next = `${template.value.slice(0, start)}${token}${template.value.slice(start)}`;
  template.value = next;
  if (area === undefined || area === null) return;
  area.value = next;
  await nextTick();
  area.focus();
  const caret = start + token.length;
  area.setSelectionRange(caret, caret);
}

const body = (): ConfigureSatisfactionSurveyRequest => {
  const text = template.value.trim();
  return {
    enabled: enabled.value,
    delayHours: delayHours.value,
    frequencyCapDays: frequencyCapDays.value,
    scale: scale.value,
    lowRatingBellEnabled: lowRatingBellEnabled.value,
    // A new reason left blank is dropped; a saved one is always sent (blank, the API refuses it rather than it being removed).
    lowRatingReasons: lowRatingReasons.value
      .map((r) => ({ id: r.id, text: r.text.trim(), archived: r.archived }))
      .filter((r) => r.text !== '' || storedReasonIds.value.has(r.id)),
    reportMinimumRole: reportMinimumRole.value,
    excludedCompanyIds: [...excludedCompanyIds.value],
    excludedTopicIds: [...excludedTopicIds.value],
    template: text === '' ? null : text,
  };
};

async function save(): Promise<void> {
  if (saveDisabled.value) return;
  await action.run({ kind: 'satisfactionSurvey.configure', productId: props.productId, body: body() });
}
</script>

<template>
  <p
    v-if="!settings.enabled"
    class="csat__off"
    role="status"
    data-part="disabled-banner"
  >
    {{ t('config.satisfactionSurvey.disabledBanner') }}
  </p>
  <ConfigCard
    :title="t('config.satisfactionSurvey.title')"
    :purpose="t('config.satisfactionSurvey.cardPurpose')"
    :state="settings.enabled ? 'on' : 'off'"
  >
    <div
      ref="root"
      class="csat"
    >
      <ConfigFirstUse
        v-if="!showEditor"
        :text="t('config.satisfactionSurvey.firstUse.text')"
      >
        <UiButton
          type="button"
          @click="start"
        >
          {{ t('config.satisfactionSurvey.firstUse.action') }}
        </UiButton>
      </ConfigFirstUse>
      <template v-else>
        <UiCheckbox
          v-model="enabled"
          :label="t('config.satisfactionSurvey.enabled')"
        />
        <div class="csat__row">
          <UiInput
            data-part="csat-delay-hours"
            :model-value="Number.isFinite(delayHours) ? String(delayHours) : ''"
            type="number"
            :control-attrs="{ min: '1', max: '720', inputmode: 'numeric' }"
            :label="t('config.satisfactionSurvey.delayHours')"
            :hint="t('config.satisfactionSurvey.delayHoursHint')"
            :error="delayHoursError"
            @update:model-value="onDelayHoursInput"
          />
          <UiInput
            data-part="csat-frequency-cap"
            :model-value="Number.isFinite(frequencyCapDays) ? String(frequencyCapDays) : ''"
            type="number"
            :control-attrs="{ min: '0', max: '365', inputmode: 'numeric' }"
            :label="t('config.satisfactionSurvey.frequencyCapDays')"
            :hint="t('config.satisfactionSurvey.frequencyCapDaysHint')"
            :error="frequencyCapDaysError"
            @update:model-value="onFrequencyCapDaysInput"
          />
        </div>
        <UiSelect
          v-model="scale"
          :label="t('config.satisfactionSurvey.scale.label')"
          :options="scaleOptions"
        />
        <UiCheckbox
          v-model="lowRatingBellEnabled"
          :label="t('config.satisfactionSurvey.lowRatingBell')"
        />
        <div
          class="csat__report-role"
          data-part="csat-report-minimum-role"
        >
          <UiSelect
            v-model="reportMinimumRole"
            :label="t('config.satisfactionSurvey.reportMinimumRole.label')"
            :options="reportMinimumRoleOptions"
          />
          <p class="csat__hint">{{ t('config.satisfactionSurvey.reportMinimumRole.hint') }}</p>
        </div>
        <section
          class="csat__exclusions"
          data-part="csat-exclusions"
        >
          <h3>{{ t('config.satisfactionSurvey.exclusions.title') }}</h3>
          <p class="csat__hint">{{ t('config.satisfactionSurvey.exclusions.hint') }}</p>
          <div class="csat__row">
            <div data-part="csat-excluded-companies">
              <UiMultiSelect
                v-model="excludedCompanyIds"
                :label="t('config.satisfactionSurvey.exclusions.companies')"
                :options="companies"
                :max="MAX_SATISFACTION_SURVEY_EXCLUDED_IDS"
              />
            </div>
            <div data-part="csat-excluded-topics">
              <UiMultiSelect
                v-model="excludedTopicIds"
                :label="t('config.satisfactionSurvey.exclusions.topics')"
                :options="topics"
                :max="MAX_SATISFACTION_SURVEY_EXCLUDED_IDS"
              />
            </div>
          </div>
        </section>
        <section class="csat__reasons">
          <h3>{{ t('config.satisfactionSurvey.reasons.title') }}</h3>
          <p class="csat__hint">{{ t('config.satisfactionSurvey.reasons.hint') }}</p>
          <div
            v-for="reason in activeReasons"
            :key="reason.id"
            class="csat__reason"
            data-part="csat-reason"
          >
            <UiInput
              v-model="reason.text"
              :label="t('config.satisfactionSurvey.reasons.label')"
            />
            <UiButton
              v-if="storedReasonIds.has(reason.id)"
              type="button"
              variant="quiet"
              data-part="csat-reason-archive"
              @click="setArchived(reason.id, true)"
            >
              {{ t('config.satisfactionSurvey.reasons.archive') }}
            </UiButton>
            <UiButton
              v-else
              type="button"
              variant="quiet"
              data-part="csat-reason-remove"
              @click="removeReason(reason.id)"
            >
              {{ t('config.satisfactionSurvey.reasons.remove') }}
            </UiButton>
          </div>
          <UiButton
            type="button"
            variant="secondary"
            data-part="csat-reason-add"
            :disabled="activeReasonsFull"
            @click="addReason"
          >
            {{ t('config.satisfactionSurvey.reasons.add') }}
          </UiButton>
          <div
            v-if="archivedReasons.length > 0"
            class="csat__archived"
            data-part="csat-archived-reasons"
          >
            <h4>{{ t('config.satisfactionSurvey.reasons.archivedTitle') }}</h4>
            <p class="csat__hint">{{ t('config.satisfactionSurvey.reasons.archivedHint') }}</p>
            <div
              v-for="reason in archivedReasons"
              :key="reason.id"
              class="csat__reason csat__reason--archived"
              data-part="csat-archived-reason"
            >
              <UiInput
                v-model="reason.text"
                :label="t('config.satisfactionSurvey.reasons.archivedLabel')"
              />
              <UiButton
                type="button"
                variant="quiet"
                data-part="csat-reason-unarchive"
                :disabled="activeReasonsFull"
                @click="setArchived(reason.id, false)"
              >
                {{ t('config.satisfactionSurvey.reasons.unarchive') }}
              </UiButton>
            </div>
          </div>
        </section>
        <UiButton
          type="button"
          variant="quiet"
          @click="useDefault"
        >
          {{ t('config.satisfactionSurvey.useDefault') }}
        </UiButton>
        <div
          class="csat__fields"
          :aria-label="t('config.satisfactionSurvey.fields')"
        >
          <span class="csat__note">{{ t('config.satisfactionSurvey.fields') }}</span>
          <UiButton
            v-for="field in SATISFACTION_SURVEY_FIELDS"
            :key="field"
            type="button"
            variant="quiet"
            @click="insert(field)"
          >
            {{ t(`config.satisfactionSurvey.field.${FIELD_LABEL[field]}`) }}
          </UiButton>
        </div>
        <UiInput
          v-model="template"
          data-part="csat-template"
          multiline
          :label="t('config.satisfactionSurvey.template')"
          :hint="t('config.satisfactionSurvey.templateHint', { max: MAX_SATISFACTION_SURVEY_CHARACTERS })"
          :error="templateError"
        />
        <figure
          v-if="preview !== ''"
          class="csat__preview"
        >
          <figcaption>{{ t('config.satisfactionSurvey.preview') }}</figcaption>
          <pre>{{ preview }}</pre>
        </figure>
      </template>
    </div>
    <div
      v-if="showEditor"
      class="csat__actions cfg-card__foot"
    >
      <p
        v-if="action.error.value"
        class="csat__error"
        role="alert"
      >
        {{ t(problemMessageKey(action.error.value, (key) => te(key))) }}
      </p>
      <UiButton
        type="button"
        data-part="csat-save"
        :busy="action.busy.value"
        :disabled="saveDisabled"
        @click="save"
      >
        {{ t('config.satisfactionSurvey.save') }}
      </UiButton>
    </div>
  </ConfigCard>
</template>

<style scoped>
.csat__off {
  margin: 0 0 var(--space-4);
  padding: var(--space-3) var(--space-4);
  border-radius: var(--radius-md);
  background: var(--color-surface-muted);
}
.csat__row {
  display: grid;
  gap: var(--space-4);
  grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
}
.csat__exclusions,
.csat__reasons {
  display: grid;
  gap: var(--space-3);
}
.csat__reason {
  display: flex;
  gap: var(--space-2);
  align-items: flex-end;
}
.csat__archived {
  display: grid;
  gap: var(--space-2);
}
.csat__archived h4 {
  margin: 0;
  font-size: var(--text-sm);
}
.csat__reason--archived {
  color: var(--color-ink-muted);
}
.csat__fields {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
}
.csat__preview pre {
  white-space: pre-wrap;
  margin: 0;
}
</style>
