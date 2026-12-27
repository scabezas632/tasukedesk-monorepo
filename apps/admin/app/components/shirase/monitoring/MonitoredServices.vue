<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef } from 'vue';
import type { MonitoredService, ServiceCatalog } from '@tasuke/sdk';
import { useMonitoringAction } from '../../../composables/useMonitoring';
import type { ServiceActions } from '../../../composables/useMonitoring';
import { catalogEntries, componentLabel } from '../../../utils/bulletins';
import { alertDay } from '../../../utils/monitoring';
import { problemCode, problemMessageKey } from '../../../utils/problem';
import { pushToast } from '../../../utils/toasts';
import { nameMatches } from '../../../utils/topic-tree';
import ConfigDialog from '../../config/ConfigDialog.vue';
import ConfigPageAction from '../../config/ConfigPageAction.vue';
import UiButton from '../../ui/UiButton.vue';
import UiChip from '../../ui/UiChip.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiInput from '../../ui/UiInput.vue';
import UiState from '../../ui/UiState.vue';
import ServiceDialog from './ServiceDialog.vue';
import ServiceName from './ServiceName.vue';
import WaitingService from './WaitingService.vue';

/** ADR-0173 §7: what each service of the monitoring affects. First the ones that came in an alert and have no component: nobody else can say what the customer notices. */
const props = defineProps<{ services: readonly MonitoredService[]; catalog: ServiceCatalog; now: number; actions: ServiceActions }>();
const { t, te, locale } = useI18n();

const options = computed(() => catalogEntries(props.catalog).map((entry) => ({ value: entry.id, label: componentLabel(entry) })));
const waiting = computed(() => props.services.filter(({ components }) => components.length === 0));
const assigned = computed(() => props.services.filter(({ components }) => components.length > 0));
const query = ref('');
const matches = computed(() => assigned.value.filter(({ name, components }) => [name, ...components.map(componentLabel)].some((words) => nameMatches(words, query.value))));

type Asked = { readonly kind: 'add' } | { readonly kind: 'change' | 'remove'; readonly service: MonitoredService };
const asked = shallowRef<Asked>();
const about = computed(() => (asked.value === undefined || asked.value.kind === 'add' ? undefined : asked.value.service));
const removal = useMonitoringAction();
function askToRemove(service: MonitoredService): void {
  removal.reset();
  asked.value = { kind: 'remove', service };
}

const root = useTemplateRef<HTMLElement>('root');
/** Where a service was before a change took it out of its list, unless whoever asked for it has gone on to something else. */
let place: { readonly part: string; readonly at: number } | undefined;
async function leaving(service: MonitoredService, change: () => Promise<void>): Promise<void> {
  const question = asked.value;
  const waited = service.components.length === 0;
  const list = waited ? waiting : matches;
  const at = list.value.findIndex(({ id }) => id === service.id);
  try {
    await change();
  } finally {
    if (asked.value === question && !list.value.some(({ id }) => id === service.id)) place = { part: waited ? 'waiting-service' : 'assigned-service', at };
  }
}
/** The focus goes to the one that takes its place, else to the first title. */
async function follow(): Promise<void> {
  if (place === undefined) return;
  const { part, at } = place;
  place = undefined;
  await nextTick();
  const rows = root.value?.querySelectorAll<HTMLElement>(`[data-part="${part}"]`) ?? [];
  (rows[Math.min(at, rows.length - 1)]?.querySelector('button') ?? root.value?.querySelector<HTMLElement>('section h2'))?.focus();
}
const tracked: ServiceActions = {
  add: (names, componentIds) => props.actions.add(names, componentIds),
  assign: (serviceId, componentIds) => leaving(about.value!, () => props.actions.assign(serviceId, componentIds)),
  remove: (serviceId) => leaving(about.value!, () => props.actions.remove(serviceId)),
};
function close(): void {
  asked.value = undefined;
  void follow();
}
async function assign(service: MonitoredService, componentIds: string[]): Promise<void> {
  try {
    await leaving(service, () => props.actions.assign(service.id, componentIds));
  } catch (failure) {
    // Somebody removed it meanwhile: its row is gone, and with it the place that would say why.
    if (!props.services.some(({ id }) => id === service.id)) pushToast({ kind: 'error', message: t(problemMessageKey(problemCode(failure), (key) => te(key))) });
    throw failure;
  } finally {
    void follow();
  }
}
async function remove(): Promise<void> {
  const question = asked.value;
  if ((await removal.run(() => tracked.remove(about.value!.id))) && asked.value === question) close();
}
</script>

<template>
  <div
    ref="root"
    class="services"
  >
    <ConfigPageAction v-if="options.length > 0">
      <UiButton
        data-part="add-services"
        @click="asked = { kind: 'add' }"
      >
        <UiIcon name="plus" />
        {{ t('shirase.monitoring.services.add') }}
      </UiButton>
    </ConfigPageAction>

    <UiState
      v-if="options.length === 0"
      kind="empty"
      :title="t('shirase.monitoring.services.noComponents.title')"
      :description="t('shirase.monitoring.services.noComponents.text')"
      data-part="no-components"
    >
      <template #actions>
        <NuxtLink
          class="services__link"
          to="/shirase/components"
        >
          {{ t('shirase.monitoring.services.noComponents.action') }}
        </NuxtLink>
      </template>
    </UiState>
    <UiState
      v-else-if="services.length === 0"
      kind="empty"
      :title="t('shirase.monitoring.services.empty.title')"
      :description="t('shirase.monitoring.services.empty.text')"
    />

    <section
      v-if="waiting.length > 0"
      class="services__block"
    >
      <h2 tabindex="-1">
        {{ t('shirase.monitoring.services.waiting') }}
      </h2>
      <p class="cfg-muted">
        {{ t('shirase.monitoring.services.waitingText') }}
      </p>
      <ul class="cfg-card services__waiting">
        <WaitingService
          v-for="service in waiting"
          :key="service.id"
          :service="service"
          :options="options"
          :now="now"
          :save="(componentIds) => assign(service, componentIds)"
          @remove="askToRemove(service)"
        />
      </ul>
    </section>

    <section
      v-if="assigned.length > 0"
      class="services__block"
    >
      <div class="services__head">
        <h2 tabindex="-1">
          {{ t('shirase.monitoring.services.assigned') }}
        </h2>
        <div
          class="services__search"
          role="search"
        >
          <UiIcon
            class="services__glass"
            name="search"
            :size="18"
          />
          <UiInput
            v-model="query"
            type="search"
            hide-label
            :label="t('shirase.monitoring.services.search')"
            :control-attrs="{ placeholder: t('shirase.monitoring.services.search') }"
          />
        </div>
      </div>
      <p
        v-if="matches.length === 0"
        class="cfg-muted"
        role="status"
      >
        {{ t('shirase.monitoring.services.noMatch') }}
      </p>
      <table
        v-else
        class="cfg-table"
        role="table"
        :aria-label="t('shirase.monitoring.services.assigned')"
      >
        <thead role="rowgroup">
          <tr role="row">
            <th
              class="services__name"
              role="columnheader"
              scope="col"
            >
              {{ t('shirase.monitoring.services.service') }}
            </th>
            <th
              role="columnheader"
              scope="col"
            >
              {{ t('shirase.monitoring.services.components') }}
            </th>
            <th
              class="cfg-table__narrow"
              role="columnheader"
              scope="col"
            >
              {{ t('shirase.monitoring.services.lastAlert') }}
            </th>
            <th
              class="services__change"
              role="columnheader"
              scope="col"
            >
              <span class="sr-only">{{ t('config.actions') }}</span>
            </th>
          </tr>
        </thead>
        <tbody role="rowgroup">
          <tr
            v-for="service in matches"
            :key="service.id"
            class="services__row"
            role="row"
            data-part="assigned-service"
          >
            <td role="cell">
              <ServiceName :name="service.name" />
            </td>
            <td
              role="cell"
              :data-label="t('shirase.monitoring.services.components')"
            >
              <ul class="cfg-chips services__components">
                <UiChip
                  v-for="component in service.components"
                  :key="component.id"
                  data-part="component"
                >
                  {{ componentLabel(component) }}
                </UiChip>
              </ul>
            </td>
            <td
              class="cfg-muted"
              role="cell"
              data-part="last-alert"
              :data-label="t('shirase.monitoring.services.lastAlert')"
            >
              {{ alertDay(service.lastAlertAt, now, locale, t) }}
            </td>
            <td role="cell">
              <UiButton
                variant="quiet"
                data-part="change-service"
                :aria-label="t('shirase.monitoring.services.changeOf', { name: service.name })"
                @click="asked = { kind: 'change', service }"
              >
                {{ t('shirase.monitoring.services.change') }}
              </UiButton>
            </td>
          </tr>
        </tbody>
      </table>
    </section>

    <ServiceDialog
      :open="asked?.kind === 'add' || asked?.kind === 'change'"
      :service="about"
      :catalog="catalog"
      :actions="tracked"
      @remove="askToRemove(about!)"
      @close="close"
    />
    <ConfigDialog
      :open="asked?.kind === 'remove'"
      :title="t('shirase.monitoring.services.removeDialog.title', { name: about?.name ?? '' })"
      :submit-label="t('shirase.monitoring.services.removeDialog.confirm')"
      :busy="removal.busy.value"
      :error="removal.code.value"
      @submit="remove"
      @close="close"
    >
      <p>{{ t('shirase.monitoring.services.removeDialog.text') }}</p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.services {
  display: grid;
  gap: var(--space-5);
}

.services__block {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.services__waiting {
  margin: 0;
  padding: 0;
  list-style: none;
}

.services__waiting > :deep(li + li) {
  border-top: 1px solid var(--color-line);
}

.services__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
}

.services__search {
  position: relative;
  flex: 0 1 20rem;
  min-width: 0;
}

.services__glass {
  position: absolute;
  inset-block-start: 50%;
  inset-inline-start: var(--space-3);
  transform: translateY(-50%);
  color: var(--color-ink-muted);
  pointer-events: none;
}

.services__search :deep(.field__control) {
  width: 100%;
  padding-inline-start: 2.5rem;
}

.services__name {
  width: 28%;
}

.services__change {
  width: 7rem;
}

.services__components :deep(li) {
  max-inline-size: 100%;
  overflow-wrap: anywhere;
}

.services__link {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  padding: var(--space-2) var(--space-4);
  font-weight: 600;
  color: var(--color-action-text);
  text-decoration: none;
  background: var(--color-surface);
  border: 1px solid var(--color-action-text);
  border-radius: var(--radius-md);
}

@media (max-width: 47.99rem) {
  .services__search {
    flex-basis: 100%;
  }

  /* «Cambiar» stands beside the name, so that a long list stays short. */
  .services__row {
    position: relative;
  }

  .services__row td:first-child {
    padding-block: var(--space-2);
    padding-inline-end: 7rem;
  }

  .services__row td:last-child {
    position: absolute;
    inset: 0 0 auto auto;
  }
}
</style>
