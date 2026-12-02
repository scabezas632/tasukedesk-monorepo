<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId } from 'vue';
import type { CreateSlaPolicyRequest, SlaPolicy } from '@tasuke/sdk';
import { problemMessageKey } from '../../../utils/problem';
import { levelRowOf, nextLevel, sectionMessageKey } from '../../../utils/sla';
import type { DurationInput, SlaErrors, SlaPriority, SlaSection, SlaTargets as Targets } from '../../../utils/sla';
import { newPolicyForm, policyForm, policyRefusal, policyRequest } from '../../../utils/sla-policies';
import type { PolicyForm, PolicyOutcome, PolicyRefusal } from '../../../utils/sla-policies';
import UiButton from '../../ui/UiButton.vue';
import UiInput from '../../ui/UiInput.vue';
import SlaTargets from './SlaTargets.vue';

/**
 * The form of an SLA policy (ADR-0060 §2): its name and its targets, the customer's per priority and the escalation levels', in hours and minutes of business time. A new
 * policy starts from the targets of the default one. The form checks only the shape; the API judges the rest (a name another policy has, the limit of policies, targets the
 * SLA cannot keep) and its refusal is said on the field or section it names. A product that does not measure the first response (ADR-0135 §1) shows those targets disabled,
 * said once: they are kept, still checked and still sent.
 */
const props = withDefaults(defineProps<{ policy?: SlaPolicy | undefined; defaults: Targets; measureFirstResponse?: boolean; save: (request: CreateSlaPolicyRequest) => Promise<PolicyOutcome> }>(), { measureFirstResponse: true });
const emit = defineEmits<{ done: []; cancel: [] }>();
const { t, te } = useI18n();
const id = useId();

const form = ref<PolicyForm>(props.policy === undefined ? newPolicyForm(props.defaults) : policyForm(props.policy));
const localErrors = ref<SlaErrors>({});
const refusal = ref<PolicyRefusal>();
const busy = ref(false);
const heading = ref<HTMLElement>();
// The form replaces the list: the focus goes to its heading so a keyboard or screen reader user knows where they are.
onMounted(() => void nextTick(() => heading.value?.focus()));

/** What is said on a section of the targets: the form's own check first, else the API's refusal when it names that section. */
function sectionError(section: SlaSection): string | undefined {
  const local = localErrors.value[section];
  if (local !== undefined) return t(local);
  return refusal.value?.section === section ? t(sectionMessageKey({ code: refusal.value.code, ...(refusal.value.problem === undefined ? {} : { problem: refusal.value.problem }) })) : undefined;
}
const fieldError = (path: string): string | undefined => {
  const key = localErrors.value[path];
  return key === undefined ? undefined : t(key);
};
const nameError = computed(() => fieldError('name') ?? (refusal.value?.section === 'name' ? t(problemMessageKey(refusal.value.code, (key) => te(key))) : undefined));
const formError = computed(() => {
  if (Object.keys(localErrors.value).length > 0) return t('config.sla.fixErrors');
  return refusal.value === undefined || refusal.value.section === 'name' ? undefined : t(problemMessageKey(refusal.value.code, (key) => te(key)));
});

const setCustomer = (priority: SlaPriority, target: string, value: DurationInput): void => void ((form.value.customerTargets[priority] as Record<string, DurationInput>)[target] = value);
const setDefaultLevel = (priority: SlaPriority, target: string, value: DurationInput): void => void ((form.value.defaultLevelTargets[priority] as Record<string, DurationInput>)[target] = value);
function setLevel(index: number, priority: SlaPriority, target: string, value: DurationInput): void {
  const row = form.value.levelTargets[index];
  if (row !== undefined) (row.targets[priority] as Record<string, DurationInput>)[target] = value;
}
const addLevel = (): void => void form.value.levelTargets.push(levelRowOf(nextLevel(form.value.levelTargets), form.value.defaultLevelTargets));
const removeLevel = (index: number): void => void form.value.levelTargets.splice(index, 1);

async function submit(): Promise<void> {
  if (busy.value) return;
  refusal.value = undefined;
  const result = policyRequest(form.value);
  if (!result.ok) {
    localErrors.value = result.errors;
    return;
  }
  localErrors.value = {};
  busy.value = true;
  try {
    const outcome = await props.save(result.request);
    if (outcome.ok) emit('done');
    else refusal.value = outcome;
  } catch (failure) {
    refusal.value = policyRefusal(failure);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <form
    class="sla"
    data-part="sla-policy-form"
    novalidate
    :aria-labelledby="`${id}-title`"
    @submit.prevent="submit"
  >
    <h3
      :id="`${id}-title`"
      ref="heading"
      class="sla__title"
      tabindex="-1"
    >
      {{ policy === undefined ? t('config.sla.policies.newTitle') : t('config.sla.policies.editTitle', { name: policy.name }) }}
    </h3>
    <UiInput
      v-model="form.name"
      class="sla__name"
      :label="t('config.sla.policies.name')"
      :hint="t('config.sla.policies.nameHint')"
      :error="nameError"
      :maxlength="200"
      autocomplete="off"
      data-part="sla-policy-name"
    />

    <section
      class="sla__section"
      data-part="sla-customer-targets"
      :aria-labelledby="`${id}-customer`"
      :aria-describedby="sectionError('customerTargets') ? `${id}-customer-error` : undefined"
    >
      <h4
        :id="`${id}-customer`"
        class="sla__heading"
      >
        {{ t('config.sla.targets.title') }}
      </h4>
      <p class="sla__note">
        {{ t('config.sla.targets.description') }}
      </p>
      <p
        v-if="sectionError('customerTargets')"
        :id="`${id}-customer-error`"
        class="sla__error"
        data-part="sla-error-customerTargets"
      >
        {{ sectionError('customerTargets') }}
      </p>
      <p
        v-if="!measureFirstResponse"
        class="sla__note"
        data-part="sla-not-measured"
      >
        {{ t('config.sla.targets.notMeasured') }}
      </p>
      <SlaTargets
        kind="customer"
        :first-response-disabled="!measureFirstResponse"
        :targets="form.customerTargets"
        :errors="localErrors"
        path="customerTargets"
        @change="setCustomer"
      />
    </section>

    <section
      class="sla__section"
      data-part="sla-level-targets"
      :aria-labelledby="`${id}-levels`"
    >
      <h4
        :id="`${id}-levels`"
        class="sla__heading"
      >
        {{ t('config.sla.levels.title') }}
      </h4>
      <p class="sla__note">
        {{ t('config.sla.levels.description') }}
      </p>
      <div
        class="sla__level"
        data-part="sla-default-level-targets"
        role="group"
        :aria-labelledby="`${id}-default`"
        :aria-describedby="sectionError('defaultLevelTargets') ? `${id}-default-error` : undefined"
      >
        <h5
          :id="`${id}-default`"
          class="sla__subheading"
        >
          {{ t('config.sla.levels.default') }}
        </h5>
        <p
          v-if="sectionError('defaultLevelTargets')"
          :id="`${id}-default-error`"
          class="sla__error"
          data-part="sla-error-defaultLevelTargets"
        >
          {{ sectionError('defaultLevelTargets') }}
        </p>
        <SlaTargets
          kind="level"
          :targets="form.defaultLevelTargets"
          :errors="localErrors"
          path="defaultLevelTargets"
          :scope="t('config.sla.levels.default')"
          @change="setDefaultLevel"
        />
      </div>
      <p
        v-if="sectionError('levelTargets')"
        :id="`${id}-levels-error`"
        class="sla__error"
        data-part="sla-error-levelTargets"
      >
        {{ sectionError('levelTargets') }}
      </p>
      <div
        v-for="(row, index) in form.levelTargets"
        :key="index"
        class="sla__level"
        data-part="sla-level-row"
        role="group"
        :aria-label="t('config.sla.levels.levelOf', { level: row.level })"
        :aria-describedby="sectionError('levelTargets') ? `${id}-levels-error` : undefined"
      >
        <div class="sla__level-head">
          <UiInput
            v-model="row.level"
            class="sla__level-number"
            :label="t('config.sla.levels.level')"
            type="number"
            :error="fieldError(`levelTargets.${index}.level`)"
            data-part="sla-level-number"
          />
          <UiButton
            type="button"
            variant="quiet"
            :aria-label="t('config.sla.levels.remove', { level: row.level })"
            @click="removeLevel(index)"
          >
            {{ t('config.sla.calendar.remove') }}
          </UiButton>
        </div>
        <SlaTargets
          kind="level"
          :targets="row.targets"
          :errors="localErrors"
          :path="`levelTargets.${index}`"
          :scope="t('config.sla.levels.levelOf', { level: row.level })"
          @change="(priority, target, value) => setLevel(index, priority, target, value)"
        />
      </div>
      <div>
        <UiButton
          type="button"
          variant="secondary"
          data-part="sla-level-add"
          @click="addLevel"
        >
          {{ t('config.sla.levels.add') }}
        </UiButton>
      </div>
    </section>

    <div class="sla__actions">
      <p
        v-if="formError"
        class="sla__error"
        role="alert"
        data-part="sla-policy-error"
      >
        {{ formError }}
      </p>
      <div class="sla__buttons">
        <UiButton
          type="submit"
          data-part="sla-policy-save"
          :busy="busy"
        >
          {{ policy === undefined ? t('config.sla.policies.create') : t('config.sla.policies.save') }}
        </UiButton>
        <UiButton
          type="button"
          variant="quiet"
          data-part="sla-policy-cancel"
          @click="emit('cancel')"
        >
          {{ t('common.cancel') }}
        </UiButton>
      </div>
    </div>
  </form>
</template>

<style scoped>
.sla {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.sla__title {
  margin: 0;
  font-size: var(--text-lg);
}

.sla__name {
  max-width: 28rem;
}

.sla__section {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  padding-block-start: var(--space-4);
  border-top: 1px solid var(--color-line);
}

.sla__heading {
  margin: 0;
  font-size: var(--text-base);
}

.sla__subheading {
  margin: 0;
  font-size: var(--text-sm);
}

.sla__note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.sla__error {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.sla__level {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.sla__level-head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: end;
}

.sla__level-number {
  width: 8rem;
}

.sla__actions {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
}

.sla__buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
