<script setup lang="ts">
import { computed } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiSelect from '../ui/UiSelect.vue';
import { isWizardStep, WIZARD_STEPS } from '../../utils/zendesk-import';
import type { StepStatus, StepStatusKind, WizardStep } from '../../utils/zendesk-import';

/**
 * The six steps of «Importar desde Zendesk» (ADR-0079 §1), presentational: each one says its state in words and with a mark, never by colour or position alone (DESIGN.md,
 * the Word-And-Mark State Rule). A phone gets a summary of where it stands and a select with the same steps. A step the wizard does not offer is disabled and says why.
 */
const props = defineProps<{ step: WizardStep; statuses: Readonly<Record<WizardStep, StepStatus>>; available: readonly WizardStep[] }>();
const emit = defineEmits<{ choose: [step: WizardStep] }>();
const { t } = useI18n();

const MARK: Partial<Readonly<Record<StepStatusKind, 'check' | 'clock' | 'triangle-alert'>>> = { done: 'check', running: 'clock', attention: 'triangle-alert' };
const words = (status: StepStatus): string => {
  const key = `zendeskImport.stepStatus.${status.reason}`;
  return status.count === undefined ? t(key) : t(key, { count: status.count }, status.count);
};

const numberOf = (name: WizardStep): number => WIZARD_STEPS.indexOf(name) + 1;
const doneCount = computed(() => WIZARD_STEPS.filter((name) => props.statuses[name].kind === 'done').length);
const options = computed(() =>
  WIZARD_STEPS.map((name) => ({
    value: name,
    label: t('zendeskImport.stepsOption', { number: numberOf(name), name: t(`zendeskImport.steps.${name}`), status: words(props.statuses[name]) }),
    disabled: !props.available.includes(name),
  })),
);
function pick(value: string): void {
  if (isWizardStep(value)) emit('choose', value);
}
</script>

<template>
  <nav
    class="zd-steps"
    :aria-label="t('zendeskImport.stepsLabel')"
  >
    <ol class="zd-steps__list">
      <li
        v-for="name in WIZARD_STEPS"
        :key="name"
      >
        <UiButton
          variant="quiet"
          class="zd-steps__step"
          :data-kind="statuses[name].kind"
          :data-part="`step-${name}`"
          :disabled="!available.includes(name)"
          :aria-current="name === step ? 'step' : undefined"
          @click="emit('choose', name)"
        >
          <span class="zd-steps__inner">
            <span
              class="zd-steps__mark"
              data-part="step-mark"
              :data-kind="statuses[name].kind"
              aria-hidden="true"
            >
              <UiIcon
                v-if="MARK[statuses[name].kind]"
                :name="MARK[statuses[name].kind] ?? 'check'"
                :size="14"
              />
              <template v-else>{{ numberOf(name) }}</template>
            </span>
            <span class="zd-steps__words">
              <span class="zd-steps__name">{{ t(`zendeskImport.steps.${name}`) }}</span>
              <span
                class="zd-steps__status"
                data-part="step-status"
              >{{ words(statuses[name]) }}</span>
            </span>
          </span>
        </UiButton>
      </li>
    </ol>

    <div class="zd-steps__phone">
      <p
        class="zd-steps__now"
        data-part="steps-now"
      >
        <span class="zd-steps__status">{{ t('zendeskImport.stepsNow', { number: numberOf(step), total: WIZARD_STEPS.length, done: doneCount }, doneCount) }}</span>
        <span class="zd-steps__now-name">{{ t(`zendeskImport.steps.${step}`) }}</span>
        <span class="zd-steps__status">{{ words(statuses[step]) }}</span>
      </p>
      <UiSelect
        class="zd-steps__select"
        data-part="steps-select"
        :label="t('zendeskImport.stepsGoTo')"
        hide-label
        controlled
        model-value=""
        :placeholder="t('zendeskImport.stepsGoTo')"
        :options="options"
        @update:model-value="pick"
      />
    </div>
  </nav>
</template>

<style scoped>
.zd-steps__list {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: var(--space-1);
  margin: 0;
  padding: 0;
  list-style: none;
}

.zd-steps__step {
  align-items: stretch;
  width: 100%;
  height: 100%;
  min-height: 3.5rem;
  padding: var(--space-2);
  text-align: start;
}

.zd-steps__step:disabled {
  opacity: 1; /* it says why it waits, and that sentence has to stay legible; `disabled` and the muted ink tell it apart */
  color: var(--color-ink-muted);
  cursor: default;
}

.zd-steps__step[data-kind='waiting'] {
  color: var(--color-ink-muted);
}

.zd-steps__step[aria-current='step'] {
  color: var(--color-ink);
  background: var(--color-selected);
}

.zd-steps__inner {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-2);
  align-items: center;
}

.zd-steps__mark {
  display: inline-grid;
  place-items: center;
  width: 1.5rem;
  height: 1.5rem;
  font-size: var(--text-sm);
  font-variant-numeric: tabular-nums;
  border: 1px solid currentcolor;
  border-radius: 50%;
}

.zd-steps__mark[data-kind='done'] {
  color: var(--color-state-on-ink);
  background: var(--color-state-on-bg);
  border-color: var(--color-state-on-line);
}

.zd-steps__mark[data-kind='attention'] {
  color: var(--color-ink);
  background: var(--color-warning-bg);
  border-color: var(--color-warning-line);
}

.zd-steps__words {
  display: grid;
  min-width: 0;
}

.zd-steps__name {
  font-size: var(--text-sm);
  font-weight: 700;
  line-height: 1.25;
}

.zd-steps__status {
  font-size: var(--text-xs);
  font-weight: 400;
  line-height: 1.25;
  color: var(--color-ink-muted);
}

.zd-steps__phone {
  display: none;
  gap: var(--space-2);
}

.zd-steps__now {
  display: grid;
  gap: var(--space-1);
}

.zd-steps__now-name {
  font-family: var(--font-title);
  font-size: var(--text-lg);
  font-weight: 800;
}

@media (min-width: 80rem) {
  .zd-steps__list {
    grid-template-columns: repeat(6, minmax(0, 1fr));
  }
}

/* A phone: where the wizard stands, then the steps in a select, the page's navigation like a section's select. */
@media (max-width: 47.99rem) {
  .zd-steps__list {
    display: none;
  }

  .zd-steps__phone {
    display: grid;
  }

  .zd-steps__select :deep(select) {
    field-sizing: fixed;
    align-self: stretch;
    width: 100%;
    min-height: var(--tap);
  }
}
</style>
