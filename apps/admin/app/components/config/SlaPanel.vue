<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { ProductSla, UpdateProductSlaRequest } from '@tasuke/sdk';
import { problemMessageKey } from '../../utils/problem';
import { timeZoneChoices } from '../../utils/products';
import { levelRowOf, nextLevel, sectionMessageKey, slaForm, slaRefusal, slaRequest } from '../../utils/sla';
import type { DurationInput, IntervalInput, SlaErrors, SlaForm, SlaPriority, SlaRefusal, SlaSaveOutcome, SlaSection, Weekday } from '../../utils/sla';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import ConfigDialog from './ConfigDialog.vue';
import SlaHolidays from './sla/SlaHolidays.vue';
import SlaSchedule from './sla/SlaSchedule.vue';
import SlaTargets from './sla/SlaTargets.vue';

/**
 * The SLA of a product (ADR-0058): whether it is measured, the pause while on hold (off by default, §3), the business calendar (zone, weekly hours, holidays), the
 * customer's targets per priority and the escalation targets per level, in hours and minutes of business time. It says how a change applies (ADR-0059) before it is
 * saved. The form checks only the shape; the API judges the rest and its refusal is said on the section it names.
 */
const props = defineProps<{ productId: string; productName: string; settings: ProductSla; save: (request: UpdateProductSlaRequest) => Promise<SlaSaveOutcome> }>();
const { t, te } = useI18n();
const id = useId();

const form = ref<SlaForm>(slaForm(props.settings));
const localErrors = ref<SlaErrors>({});
const refusal = ref<SlaRefusal>();
const busy = ref(false);
watch(
  () => props.settings,
  (settings) => {
    form.value = slaForm(settings);
    localErrors.value = {};
    refusal.value = undefined;
    pendingOff.value = undefined;
  },
);

const turningOn = computed(() => form.value.enabled && !props.settings.enabled);
const zones = computed(() => timeZoneChoices(form.value.calendar.timeZone).map((zone) => ({ value: zone, label: zone.replaceAll('_', ' ') })));

/** What is said on a section: the form's own check first, else the API's refusal when it names that section. */
function sectionError(section: SlaSection): string | undefined {
  const local = localErrors.value[section];
  if (local !== undefined) return t(local);
  return refusal.value?.section === section ? t(sectionMessageKey(refusal.value)) : undefined;
}
const fieldError = (path: string): string | undefined => {
  const key = localErrors.value[path];
  return key === undefined ? undefined : t(key);
};
const formError = computed(() => {
  if (Object.keys(localErrors.value).length > 0) return t('config.sla.fixErrors');
  return refusal.value === undefined ? undefined : t(problemMessageKey(refusal.value.code, (key) => te(key)));
});

const setSchedule = (schedule: Record<Weekday, IntervalInput[]>): void => void (form.value.calendar.weeklySchedule = schedule);
const setHolidays = (holidays: string[]): void => void (form.value.calendar.holidays = holidays);
const setCustomer = (priority: SlaPriority, target: string, value: DurationInput): void => void ((form.value.customerTargets[priority] as Record<string, DurationInput>)[target] = value);
const setDefaultLevel = (priority: SlaPriority, target: string, value: DurationInput): void => void ((form.value.defaultLevelTargets[priority] as Record<string, DurationInput>)[target] = value);
function setLevel(index: number, priority: SlaPriority, target: string, value: DurationInput): void {
  const row = form.value.levelTargets[index];
  if (row !== undefined) (row.targets[priority] as Record<string, DurationInput>)[target] = value;
}
const addLevel = (): void => void form.value.levelTargets.push(levelRowOf(nextLevel(form.value.levelTargets), form.value.defaultLevelTargets));
const removeLevel = (index: number): void => void form.value.levelTargets.splice(index, 1);

/** The request waiting for the administrator to confirm that the SLA is turned off (ADR-0059: tickets created while it is off never get a clock). */
const pendingOff = ref<UpdateProductSlaRequest>();

async function submit(): Promise<void> {
  if (busy.value) return;
  refusal.value = undefined;
  const result = slaRequest(form.value);
  if (!result.ok) {
    localErrors.value = result.errors;
    return;
  }
  localErrors.value = {};
  if (props.settings.enabled && !result.request.enabled) {
    pendingOff.value = result.request;
    return;
  }
  await send(result.request);
}

/** A cancel keeps the form as it is and saves nothing. */
const cancelOff = (): void => void (pendingOff.value = undefined);
async function confirmOff(): Promise<void> {
  const request = pendingOff.value;
  pendingOff.value = undefined;
  if (request !== undefined) await send(request);
}

async function send(request: UpdateProductSlaRequest): Promise<void> {
  busy.value = true;
  try {
    const outcome = await props.save(request);
    if (!outcome.ok) refusal.value = outcome;
  } catch (failure) {
    refusal.value = slaRefusal(failure);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section
    class="sla"
    :aria-label="t('config.sla.title')"
  >
    <div
      class="sla__notice"
      role="note"
      data-part="sla-notice"
      :aria-labelledby="`${id}-notice`"
    >
      <h2
        :id="`${id}-notice`"
        class="sla__notice-title"
      >
        {{ t('config.sla.notice.title') }}
      </h2>
      <ul>
        <li>{{ t('config.sla.notice.notRetroactive') }}</li>
        <li>{{ t('config.sla.notice.targets') }}</li>
        <li>{{ t('config.sla.notice.calendar') }}</li>
      </ul>
      <p
        v-if="turningOn"
        class="sla__enabling"
        data-part="sla-notice-enabling"
        aria-live="polite"
      >
        {{ t('config.sla.notice.enabling') }}
      </p>
    </div>

    <form
      class="sla__form"
      data-part="sla-form"
      novalidate
      @submit.prevent="submit"
    >
      <div class="sla__switches">
        <UiCheckbox
          v-model="form.enabled"
          :label="t('config.sla.enabled')"
          data-part="sla-enabled"
        />
        <div>
          <UiCheckbox
            v-model="form.pauseOnHold"
            :label="t('config.sla.pauseOnHold')"
            data-part="sla-pause"
          />
          <p
            class="sla__note"
            data-part="sla-pause-hint"
          >
            {{ t('config.sla.pauseOnHoldHint') }}
          </p>
        </div>
      </div>

      <section
        class="sla__section"
        :aria-labelledby="`${id}-calendar`"
      >
        <h3
          :id="`${id}-calendar`"
          class="sla__heading"
        >
          {{ t('config.sla.calendar.title') }}
        </h3>
        <p class="sla__note">
          {{ t('config.sla.calendar.description') }}
        </p>
        <div
          class="sla__zone"
          data-part="sla-time-zone"
        >
          <label
            class="sla__label"
            :for="`${id}-zone`"
          >{{ t('config.sla.calendar.timeZone') }}</label>
          <select
            :id="`${id}-zone`"
            v-model="form.calendar.timeZone"
            class="sla__control"
            :aria-invalid="sectionError('timeZone') ? 'true' : undefined"
            :aria-describedby="sectionError('timeZone') ? `${id}-zone-error` : undefined"
          >
            <option
              v-for="zone in zones"
              :key="zone.value"
              :value="zone.value"
            >
              {{ zone.label }}
            </option>
          </select>
          <p
            v-if="sectionError('timeZone')"
            :id="`${id}-zone-error`"
            class="sla__error"
            data-part="sla-error-timeZone"
          >
            {{ sectionError('timeZone') }}
          </p>
        </div>
        <SlaSchedule
          :schedule="form.calendar.weeklySchedule"
          :errors="localErrors"
          :error="sectionError('weeklySchedule')"
          @update:schedule="setSchedule"
        />
        <SlaHolidays
          :holidays="form.calendar.holidays"
          :error="sectionError('holidays')"
          @update:holidays="setHolidays"
        />
      </section>

      <section
        class="sla__section"
        data-part="sla-customer-targets"
        :aria-labelledby="`${id}-customer`"
        :aria-describedby="sectionError('customerTargets') ? `${id}-customer-error` : undefined"
      >
        <h3
          :id="`${id}-customer`"
          class="sla__heading"
        >
          {{ t('config.sla.targets.title') }}
        </h3>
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
        <SlaTargets
          kind="customer"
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
        <h3
          :id="`${id}-levels`"
          class="sla__heading"
        >
          {{ t('config.sla.levels.title') }}
        </h3>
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
          <h4
            :id="`${id}-default`"
            class="sla__subheading"
          >
            {{ t('config.sla.levels.default') }}
          </h4>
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
          data-part="sla-error"
        >
          {{ formError }}
        </p>
        <UiButton
          type="submit"
          data-part="sla-save"
          :busy="busy"
        >
          {{ t('config.sla.save') }}
        </UiButton>
      </div>
    </form>

    <ConfigDialog
      :open="pendingOff !== undefined"
      :title="t('config.sla.disable.title')"
      :submit-label="t('config.sla.disable.confirm')"
      :busy="busy"
      @submit="confirmOff"
      @close="cancelOff"
    >
      <div
        v-if="pendingOff !== undefined"
        class="sla__disable"
        data-part="sla-disable-dialog"
      >
        <p>{{ t('config.sla.disable.stops') }}</p>
        <p>{{ t('config.sla.disable.notRetroactive') }}</p>
      </div>
    </ConfigDialog>
  </section>
</template>

<style scoped>
.sla {
  display: grid;
  gap: var(--space-4);
  max-width: 56rem;
  min-width: 0;
}

.sla__notice {
  padding: var(--space-3) var(--space-4);
  background: var(--color-surface-sunken);
  border-inline-start: 4px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  font-size: var(--text-sm);
}

.sla__notice ul {
  margin: var(--space-2) 0 0;
  padding-inline-start: var(--space-4);
}

.sla__notice-title {
  margin: 0;
  font-size: var(--text-base);
}

.sla__enabling {
  margin: var(--space-2) 0 0;
  font-weight: 700;
}

.sla__form {
  display: grid;
  gap: var(--space-5);
  min-width: 0;
}

.sla__switches {
  display: grid;
  gap: var(--space-2);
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
  font-size: var(--text-lg);
}

.sla__subheading {
  margin: 0;
  font-size: var(--text-base);
}

.sla__note {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.sla__zone {
  display: grid;
  gap: var(--space-1);
  max-width: 24rem;
}

.sla__label {
  font-size: var(--text-sm);
  font-weight: 600;
}

.sla__control {
  min-width: 0;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  color: var(--color-ink);
}

.sla__control[aria-invalid='true'] {
  border-width: 2px;
  background: var(--hatch), var(--color-surface);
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

.sla__disable p {
  margin: 0 0 var(--space-2);
}

.sla__actions {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
}
</style>
