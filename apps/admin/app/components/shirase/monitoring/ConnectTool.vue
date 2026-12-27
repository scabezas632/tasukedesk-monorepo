<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue';
import type { MonitoredServiceList, MonitoringConnectionCreated, MonitoringSignal, MonitoringSignalPage } from '@tasuke/sdk';
import { useMonitoringAction } from '../../../composables/useMonitoring';
import { startPolling } from '../../../composables/usePolling';
import { firstSignal, labelToSend, MONITORING_TOOLS, namesItsLabel, signalsAddress, TOOL_ICONS, USUAL_LABEL, withoutComponent } from '../../../utils/monitoring';
import type { MonitoringTool } from '../../../utils/monitoring';
import { problemMessageKey } from '../../../utils/problem';
import UiButton from '../../ui/UiButton.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiInput from '../../ui/UiInput.vue';
import UiNotice from '../../ui/UiNotice.vue';
import FirstSignal from './FirstSignal.vue';
import ToolSteps from './ToolSteps.vue';

/**
 * The guided page that connects a tool, in three blocks. The key lives only in the state of this component: never in the address, in storage, in a log or in the title, so leaving
 * the page forgets it (it can be changed on the page of the connection).
 */
const props = defineProps<{ tool: MonitoringTool }>();
const { t, te } = useI18n();
const api = useApi();
const POLL_MS = 5000;
const WAIT_MS = 5 * 60_000;
/** How long one of those questions may take: the next one waits for it. */
const ANSWER_MS = 10_000;

const nameOf = (tool: MonitoringTool): string => (tool === 'OTHER' ? '' : t(`shirase.monitoring.tools.${tool}`));
const chosen = ref<MonitoringTool>(props.tool);
const name = ref(nameOf(props.tool));
const label = ref(USUAL_LABEL);
const nameError = ref(false);
function choose(tool: MonitoringTool): void {
  if (name.value === nameOf(chosen.value)) name.value = nameOf(tool);
  chosen.value = tool;
}

const made = ref<{ id: string; key: string; url: string }>();
const signal = ref<MonitoringSignal>();
const timedOut = ref(false);
/** The last time it asked, it had no answer. */
const unread = ref(false);
/** The services of the first signal taken that nobody said yet what they affect. */
const missing = ref<readonly string[]>([]);
const now = ref(Date.now());
let since = 0;
let stop: (() => void) | undefined;
let reading = false;
let gone = false;
onBeforeUnmount(() => {
  gone = true;
  stop?.();
});

async function askWhatIsLeft(names: readonly string[]): Promise<void> {
  try {
    missing.value = withoutComponent(names, (await api<MonitoredServiceList>('/api/monitoring/services', { timeout: ANSWER_MS })).items);
  } catch {
    // The connection works all the same, and «Monitoreo» says what is left.
  }
}

async function poll(): Promise<void> {
  now.value = Date.now();
  if (reading) return;
  reading = true;
  try {
    const page = await api<MonitoringSignalPage>(`/api/monitoring/connections/${encodeURIComponent(made.value!.id)}/signals?limit=100`, { timeout: ANSWER_MS });
    unread.value = false;
    signal.value = firstSignal(page.items) ?? signal.value;
    timedOut.value = signal.value === undefined && now.value - since >= WAIT_MS; // said of an answer only: not being able to ask is not a tool that sends nothing
    if (signal.value?.ignored === null) {
      stop?.();
      void askWhatIsLeft(signal.value.services);
    }
  } catch {
    unread.value = true; // the next turn asks again
  } finally {
    reading = false;
  }
}

const creation = useMonitoringAction();
async function create(): Promise<void> {
  nameError.value = name.value.trim() === '';
  if (nameError.value || made.value) return;
  await creation.run(async () => {
    const body = { tool: chosen.value, name: name.value.trim(), ...labelToSend(chosen.value, label.value) };
    const { id, key, signalsUrl } = await api<MonitoringConnectionCreated>('/api/monitoring/connections', { method: 'POST', body });
    if (gone) return;
    made.value = { id, key, url: signalsAddress(signalsUrl) };
    since = Date.now();
    stop = startPolling(() => void poll(), POLL_MS);
  });
}

const refusal = computed(() => {
  const code = creation.code.value;
  if (code === undefined) return undefined;
  // Without an answer it may have been created all the same, and trying again would leave two.
  return t(['UNKNOWN', 'INTERNAL_ERROR'].includes(code) ? 'shirase.monitoring.connectPage.unsure' : problemMessageKey(code, (key) => te(key)));
});

const pasteTitle = computed(() => {
  if (chosen.value === 'OTHER') return t('shirase.monitoring.connectPage.pasteOther');
  const tool = t(`shirase.monitoring.tools.${chosen.value}`);
  return t(`shirase.monitoring.connectPage.${chosen.value === 'ALERTMANAGER' ? 'pasteAlertmanager' : 'paste'}`, { tool });
});
</script>

<template>
  <div class="cfg-card connect">
    <section class="connect__block">
      <span
        class="connect__number"
        aria-hidden="true"
      ><UiIcon
        v-if="made"
        name="check"
        :size="16"
      /><template v-else>1</template></span>
      <form
        class="connect__body"
        novalidate
        @submit.prevent="create"
      >
        <h2 id="connect-tool">
          {{ t('shirase.monitoring.connectPage.tool') }}
        </h2>
        <p
          v-if="made"
          class="sr-only"
          role="status"
        >
          {{ t('shirase.monitoring.connectPage.created') }}
        </p>
        <fieldset
          class="connect__fields"
          :disabled="made || creation.busy.value ? true : undefined"
          aria-labelledby="connect-tool"
        >
          <div class="connect__tools">
            <label
              v-for="option in MONITORING_TOOLS"
              :key="option"
              class="connect__tool"
            >
              <input
                class="sr-only"
                type="radio"
                name="tool"
                :value="option"
                :checked="chosen === option"
                @change="choose(option)"
              >
              <UiIcon :name="TOOL_ICONS[option]" />
              {{ t(option === 'OTHER' ? 'shirase.monitoring.connectPage.other' : `shirase.monitoring.tools.${option}`) }}
            </label>
          </div>
          <div
            class="connect__field"
            data-part="name"
          >
            <UiInput
              v-model="name"
              :label="t('shirase.monitoring.connectPage.name')"
              :hint="t('shirase.monitoring.connectPage.nameHint')"
              :error="nameError ? t('config.name.empty') : undefined"
              :maxlength="100"
              required
            />
          </div>
          <div
            v-if="namesItsLabel(chosen)"
            class="connect__field"
            data-part="label"
          >
            <UiInput
              v-model="label"
              :label="t('shirase.monitoring.connectPage.label')"
              :hint="t('shirase.monitoring.connectPage.labelHint')"
              :maxlength="100"
            />
          </div>
        </fieldset>
        <UiNotice
          v-if="refusal"
          tone="error"
        >
          {{ refusal }}
        </UiNotice>
        <div v-if="!made">
          <UiButton
            type="submit"
            data-part="create"
            :busy="creation.busy.value"
          >
            {{ t('shirase.monitoring.connectPage.create') }}
          </UiButton>
        </div>
      </form>
    </section>

    <template v-if="made">
      <section class="connect__block">
        <span
          class="connect__number"
          aria-hidden="true"
        >2</span>
        <div class="connect__body">
          <h2>{{ pasteTitle }}</h2>
          <UiNotice
            tone="warning"
            silent
          >
            {{ t('shirase.monitoring.connectPage.copyNow') }}
          </UiNotice>
          <ToolSteps
            :tool="chosen"
            :url="made.url"
            :secret="made.key"
          />
        </div>
      </section>
      <section class="connect__block">
        <span
          class="connect__number"
          aria-hidden="true"
        >3</span>
        <div class="connect__body">
          <h2>{{ t('shirase.monitoring.connectPage.check') }}</h2>
          <FirstSignal
            :connection-id="made.id"
            :tool="chosen"
            :url="made.url"
            :secret="made.key"
            :signal="signal"
            :missing="missing"
            :timed-out="timedOut"
            :unread="unread"
            :now="now"
          />
        </div>
      </section>
    </template>
  </div>
</template>

<style scoped>
.connect {
  display: grid;
  gap: var(--space-6);
  max-width: 52rem;
}

.connect__block {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-3);
  align-items: start;
}

.connect__number {
  display: inline-grid;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  font-weight: 700;
  border: 2px solid var(--color-line-strong);
  border-radius: 50%;
}

.connect__body {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.connect__fields {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.connect__tools {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.connect__tool {
  display: inline-flex;
  flex: 1 1 8rem;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: var(--tap);
  padding: var(--space-2) var(--space-3);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.connect__tool:has(input:checked) {
  padding: calc(var(--space-2) - 1px) calc(var(--space-3) - 1px);
  font-weight: 700;
  background: var(--color-selected);
  border: 2px solid var(--color-action-text);
}

.connect__tool:has(input:focus-visible) {
  outline: 3px solid var(--color-focus-on-surface);
  outline-offset: var(--focus-offset);
}

.connect__fields:disabled .connect__tool {
  cursor: default;
}

.connect__field {
  max-width: 28rem;
}

@media (max-width: 47.99rem) {
  .connect__block {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
