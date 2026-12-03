<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue';
import type { ProductSla, Team, UpdateProductSlaRequest } from '@tasuke/sdk';
import { problemMessageKey } from '../../utils/problem';
import { teamRows } from '../../utils/product-config';
import { timeZoneChoices } from '../../utils/products';
import { sectionMessageKey, slaForm, slaRefusal, slaRequest, targetsForm } from '../../utils/sla';
import type { IntervalInput, SlaErrors, SlaForm, SlaRefusal, SlaSaveOutcome, SlaSection, Weekday } from '../../utils/sla';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import ConfigCard from './ConfigCard.vue';
import ConfigDialog from './ConfigDialog.vue';
import SlaHolidays from './sla/SlaHolidays.vue';
import SlaSchedule from './sla/SlaSchedule.vue';

/**
 * The «General» tab of the SLA of a product (ADR-0058, ADR-0060 §2): whether it is measured, the pause while on hold (off by default, §3), whether the first response is measured (on by default, ADR-0135 §1), which escalated teams measure the time to take (on by default, ADR-0136 §1) and the business calendar (zone,
 * weekly hours, holidays), which all the policies of the product share. The targets belong to the policies and are edited in their tab; the whole-SLA PUT still carries
 * the default policy's targets, so it sends them as they were last read, unchanged. It says how a change applies (ADR-0059) before it is saved: the notice sits right above
 * the save button. The state tag says what is saved, not the unsaved tick of the switch. The form checks only the shape; the API judges the rest and its refusal is said on
 * the section it names.
 */
const props = withDefaults(
  defineProps<{ productId: string; productName: string; settings: ProductSla; save: (request: UpdateProductSlaRequest) => Promise<SlaSaveOutcome>; teams?: readonly Team[] }>(),
  { teams: () => [] },
);
const { t, te } = useI18n();
const id = useId();

const form = ref<SlaForm>(slaForm(props.settings));
const localErrors = ref<SlaErrors>({});
const refusal = ref<SlaRefusal>();
const busy = ref(false);
/**
 * What the form edits of the SLA read, and whose it is: the SLA of another product always starts the form over, even with the same switch, pause and calendar; a new reading
 * of the same product's default targets alone (a policy edited in its tab) keeps what the administrator typed here.
 */
const generalOf = (settings: ProductSla): string => JSON.stringify({ enabled: settings.enabled, pauseOnHold: settings.pauseOnHold, measureFirstResponse: settings.measureFirstResponse, unmeasuredTakeTeamIds: settings.unmeasuredTakeTeamIds, calendar: settings.calendar });
watch(
  () => `${props.productId}\n${generalOf(props.settings)}`,
  () => {
    form.value = slaForm(props.settings);
    localErrors.value = {};
    refusal.value = undefined;
    pendingOff.value = undefined;
  },
);

/** The teams that can measure the time to take: the escalated ones (level 2 or higher), as every list of teams orders them; the help desk has no such clock (ADR-0136 §1). */
const escalatedTeams = computed(() => teamRows(props.teams.filter((team) => !team.helpDesk && team.level >= 2)));
const measuresTake = (teamId: string): boolean => !form.value.unmeasuredTakeTeamIds.includes(teamId);
/** Turning a switch off adds the team to the list; turning it on removes it. */
function setMeasuresTake(teamId: string, measured: boolean): void {
  const others = form.value.unmeasuredTakeTeamIds.filter((id) => id !== teamId);
  form.value.unmeasuredTakeTeamIds = measured ? others : [...others, teamId];
}

const turningOn = computed(() => form.value.enabled && !props.settings.enabled);
const zones = computed(() => timeZoneChoices(form.value.calendar.timeZone).map((zone) => ({ value: zone, label: zone.replaceAll('_', ' ') })));

/** What is said on a section: the form's own check first, else the API's refusal when it names that section. */
function sectionError(section: SlaSection): string | undefined {
  const local = localErrors.value[section];
  if (local !== undefined) return t(local);
  return refusal.value?.section === section ? t(sectionMessageKey(refusal.value)) : undefined;
}
const formError = computed(() => {
  if (Object.keys(localErrors.value).length > 0) return t('config.sla.fixErrors');
  return refusal.value === undefined ? undefined : t(problemMessageKey(refusal.value.code, (key) => te(key)));
});

const setSchedule = (schedule: Record<Weekday, IntervalInput[]>): void => void (form.value.calendar.weeklySchedule = schedule);
const setHolidays = (holidays: string[]): void => void (form.value.calendar.holidays = holidays);
/** The request waiting for the administrator to confirm that the SLA is turned off (ADR-0059: tickets created while it is off never get a clock). */
const pendingOff = ref<UpdateProductSlaRequest>();

async function submit(): Promise<void> {
  if (busy.value) return;
  refusal.value = undefined;
  const result = slaRequest({ ...form.value, ...targetsForm(props.settings) });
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
    <form
      class="sla__form"
      data-part="sla-form"
      novalidate
      @submit.prevent="submit"
    >
      <div
        class="sla__card cfg-card"
        data-part="sla-measurement"
      >
        <header class="sla__head">
          <div class="sla__heading">
            <h2>
              {{ t('config.sla.measurementTitle') }}
            </h2>
            <p
              class="sla__note"
              data-part="card-purpose"
            >
              {{ t('config.sla.measurementPurpose') }}
            </p>
          </div>
          <UiStateTag :state="settings.enabled ? 'on' : 'off'" />
        </header>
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
        <div>
          <UiCheckbox
            v-model="form.measureFirstResponse"
            :label="t('config.sla.measureFirstResponse')"
            data-part="sla-measure-first-response"
          />
          <p
            class="sla__note"
            data-part="sla-measure-first-response-hint"
          >
            {{ t('config.sla.measureFirstResponseHint') }}
          </p>
        </div>
        <div
          v-if="escalatedTeams.length > 0"
          class="sla__take"
          data-part="sla-take-teams"
        >
          <h3 class="sla__subhead">
            {{ t('config.sla.takeTeams.title') }}
          </h3>
          <p
            class="sla__note"
            data-part="sla-take-teams-hint"
          >
            {{ t('config.sla.takeTeams.hint') }}
          </p>
          <div
            v-for="team in escalatedTeams"
            :key="team.id"
            class="sla__team"
            role="group"
            :aria-label="team.name"
            :data-part="`sla-take-team-${team.id}`"
          >
            <span class="sla__team-name">{{ team.name }}</span>
            <UiCheckbox
              :model-value="measuresTake(team.id)"
              :label="t('config.sla.takeTeams.measure')"
              @update:model-value="(measured: boolean) => setMeasuresTake(team.id, measured)"
            />
          </div>
          <p
            v-if="sectionError('unmeasuredTakeTeamIds')"
            class="sla__error"
            data-part="sla-error-unmeasuredTakeTeamIds"
          >
            {{ sectionError('unmeasuredTakeTeamIds') }}
          </p>
        </div>
        </div>
      </div>

      <div class="sla__card cfg-card">
        <p
          class="sla__note"
          data-part="sla-targets-moved"
        >
          {{ t('config.sla.general.targetsMoved') }}
        </p>
      </div>

      <ConfigCard
        class="sla__section"
        :title="t('config.sla.calendar.title')"
        :purpose="t('config.sla.calendar.description')"
      >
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
      </ConfigCard>

      <div class="sla__actions">
        <UiNotice
          class="sla__notice"
          tone="info"
          role="note"
          data-part="sla-notice"
          :title="t('config.sla.notice.title')"
          :aria-label="t('config.sla.notice.title')"
        >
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
        </UiNotice>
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
  min-width: 0;
}

.sla__notice {
  justify-self: stretch;
}

.sla__notice ul {
  max-width: 70ch;
  margin: var(--space-1) 0 0;
  padding-inline-start: var(--space-4);
}

.sla__enabling {
  margin: var(--space-2) 0 0;
  font-weight: 700;
}

/* The form's fields keep the width they have inside a card that reaches the edge of the page: its head runs the width of the card, the rest keeps the measure. */
.sla__form {
  --config-card-measure: 56rem;

  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.sla__card {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.sla__card > :not(.sla__head) {
  max-width: var(--config-card-measure);
}

.sla__section {
  min-width: 0;
}

.sla__head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
}

.sla__heading {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
}

.sla__head h2 {
  margin: 0;
  font-size: var(--text-lg);
}

.sla__switches {
  display: grid;
  gap: var(--space-2);
}

.sla__take {
  display: grid;
  gap: var(--space-2);
}

.sla__team {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-3);
}

.sla__team-name {
  min-width: 10rem;
  font-weight: 600;
}

.sla__subhead {
  margin: 0;
  font-size: var(--text-md);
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
  background: var(--color-error-bg);
  border-color: var(--color-error-line);
}

.sla__error {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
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
