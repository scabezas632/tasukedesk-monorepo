<script setup lang="ts">
import { computed, ref } from 'vue';
import type { StatusPages } from '@tasuke/sdk';
import { useMonitoringAction } from '../../../composables/useMonitoring';
import type { StatusPagesActions } from '../../../composables/useStatusPages';
import { problemMessageKey } from '../../../utils/problem';
import { browserTimeZone, timeZoneChoices } from '../../../utils/products';
import { componentsWords, countsLine, statusPageRows, zoneWords } from '../../../utils/status-pages';
import type { StatusPageRow } from '../../../utils/status-pages';
import { pushToast } from '../../../utils/toasts';
import ConfigFirstUse from '../../config/ConfigFirstUse.vue';
import ConfigPageAction from '../../config/ConfigPageAction.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiNotice from '../../ui/UiNotice.vue';
import UiSelect from '../../ui/UiSelect.vue';
import ShiraseLink from '../ShiraseLink.vue';
import AddressDialog from './AddressDialog.vue';
import StatusPageItem from './StatusPageItem.vue';
import TurnOnDialog from './TurnOnDialog.vue';

/**
 * ADR-0173 §8, §9: the public pages of the organization, the general one and that of each system, each with its switch. Turning one on asks first, because anybody with the link will see it;
 * turning it off does not: it is undone by turning it on. Only the administrator of the organization changes them; everyone else in Shirase reads the same and copies the links.
 */
const props = defineProps<{ pages: StatusPages; administers: boolean; actions: StatusPagesActions }>();
const { t, te, locale } = useI18n();
const copy = (key: string, named: Record<string, unknown> = {}): string => t(`shirase.statusPage.${key}`, named);
const { busy, code, reset, run } = useMonitoringAction();

const rows = computed(() => statusPageRows(props.pages));
const nothing = computed(() => props.pages.groups.length === 0 && props.pages.ungrouped.components.length === 0);
const words = computed(() => ({ on: copy('on'), off: copy('off') }));
const ungroupedWords = computed(() => ({ on: copy('ungrouped.on'), off: copy('ungrouped.off') }));

/** Without a component a page answers as one that is off: the list says so, and does not offer to turn it on. */
const empty = ({ page }: StatusPageRow): boolean => page.components.length === 0;
function lineOf(row: StatusPageRow): string {
  const lacks = empty(row) && !row.page.on;
  if (row.name !== null) return lacks ? copy('group.needsComponents') : countsLine(row.page, t);
  if (!lacks) return copy('general.line');
  return `${copy('general.line')} ${copy(props.pages.groups.length === 0 ? 'general.needsUngrouped' : 'general.needsSystem')}`;
}
const unseenOf = (row: StatusPageRow): string | undefined => (row.page.on && empty(row) ? copy(row.name === null ? 'general.unseen' : 'group.unseen') : undefined);

/** The page about to be turned on, and the one whose address changes: this one is reached from its row or from the question of the other, where it comes back. */
const asking = ref<string>();
const moving = ref<string>();
const rowOf = (key: string | undefined): StatusPageRow | undefined => rows.value.find((row) => row.key === key);
const moved = computed(() => rowOf(moving.value));
const asked = computed(() => (moved.value === undefined ? rowOf(asking.value) : undefined));
/** A refusal is said in the dialog that asked, and above the list when there is none, or its system is gone. */
const notice = computed(() => (code.value === undefined || asked.value !== undefined || moved.value !== undefined ? undefined : t(problemMessageKey(code.value, (key) => te(key)))));

/** What the switch that was pressed is waiting for. */
const UNGROUPED = 'ungrouped';
const switching = ref<string>();
async function change(key: string, action: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  switching.value = key;
  await run(action);
  switching.value = undefined;
}
function toggle({ key, page }: StatusPageRow): void {
  if (page.on) return void change(key, () => props.actions.turn(key, false));
  if (busy.value) return;
  reset();
  asking.value = key;
}
const toggleUngrouped = (): Promise<void> => change(UNGROUPED, () => props.actions.configure({ showsUngrouped: !props.pages.ungrouped.shown }));

function leaveQuestion(): void {
  asking.value = undefined;
  reset();
}
function leaveAddress(): void {
  moving.value = undefined;
  reset();
}
async function turnOn({ key, name }: StatusPageRow): Promise<void> {
  if (!(await run(() => props.actions.turn(key, true)))) return;
  asking.value = undefined;
  pushToast({ kind: 'success', message: name === null ? copy('toast.generalTurnedOn') : copy('toast.turnedOn', { name }) });
}
function askAddress(key: string): void {
  reset();
  moving.value = key;
}
async function saveAddress({ key, page }: StatusPageRow, slug: string): Promise<void> {
  if (slug !== page.slug) {
    if (!(await run(() => props.actions.move(key, slug)))) return;
    pushToast({ kind: 'success', message: copy('toast.addressSaved') });
  }
  leaveAddress();
}

/** While nobody chose one, the first page that is turned on takes that of the browser; one that was turned on without any says its hours in UTC. */
const zone = computed(() => props.pages.timeZone ?? (rows.value.some(({ page }) => page.on) ? 'UTC' : browserTimeZone() || 'UTC'));
const zoneLabel = (value: string): string => value.replaceAll('_', ' ');
const zones = computed(() => timeZoneChoices(zone.value).map((value) => ({ value, label: zoneLabel(value) })));
async function chooseZone(timeZone: string): Promise<void> {
  if (await run(() => props.actions.configure({ timeZone }))) pushToast({ kind: 'success', message: copy('toast.zoneSaved') });
}
</script>

<template>
  <div class="pages">
    <p
      v-if="!administers"
      class="cfg-muted"
      data-part="read-only"
    >
      {{ copy('readOnly') }}
    </p>
    <ConfigPageAction v-if="administers">
      <ShiraseLink
        to="/platform/brand"
        data-part="brand"
      >
        <UiIcon name="brush" />{{ copy('brand') }}
      </ShiraseLink>
    </ConfigPageAction>
    <UiNotice
      v-if="notice"
      tone="error"
      data-part="notice"
    >
      {{ notice }}
    </UiNotice>

    <section
      v-if="nothing"
      class="cfg-card pages__first"
    >
      <h2>{{ copy('firstUse.title') }}</h2>
      <ConfigFirstUse :text="copy('firstUse.text')">
        <ShiraseLink
          v-if="administers"
          to="/shirase/components"
          look="action"
        >
          {{ copy('firstUse.action') }}
        </ShiraseLink>
      </ConfigFirstUse>
    </section>
    <template v-else>
      <ul
        class="cfg-card pages__list"
        :aria-label="copy('list')"
      >
        <StatusPageItem
          v-for="row in rows"
          :key="row.key"
          :name="row.name ?? copy('general.name')"
          :label="row.name === null ? copy('general.label') : copy('group.label', { name: row.name })"
          :line="lineOf(row)"
          :state="empty(row) ? undefined : row.page.state"
          :on="row.page.on"
          :words="words"
          :url="row.page.on ? row.page.url : undefined"
          :unseen="unseenOf(row)"
          :administers="administers"
          :disabled="empty(row) && !row.page.on"
          :busy="switching === row.key"
          @toggle="toggle(row)"
          @change="askAddress(row.key)"
        />
        <StatusPageItem
          v-if="pages.ungrouped.components.length > 0"
          :name="copy('ungrouped.name')"
          :label="copy('ungrouped.label')"
          :line="copy('ungrouped.line', { components: componentsWords(pages.ungrouped.components, locale, t) })"
          :on="pages.ungrouped.shown"
          :words="ungroupedWords"
          :administers="administers"
          :busy="switching === UNGROUPED"
          @toggle="toggleUngrouped"
        />
      </ul>
      <section
        class="cfg-card pages__setting"
        data-part="zone"
      >
        <div>
          <h2 class="pages__title">
            {{ copy('zone.title') }}
          </h2>
          <p class="cfg-muted">
            {{ copy('zone.line', { zone: zoneWords(zone, locale) }) }}
          </p>
        </div>
        <UiSelect
          v-if="administers"
          class="pages__select"
          :label="copy('zone.title')"
          hide-label
          controlled
          :model-value="zone"
          :options="zones"
          @update:model-value="chooseZone"
        />
        <span v-else>{{ zoneLabel(zone) }}</span>
      </section>
      <UiNotice
        tone="info"
        silent
      >
        {{ copy('sameInstallation') }}
      </UiNotice>
    </template>

    <TurnOnDialog
      :row="asked"
      :busy="busy"
      :error="code"
      @submit="asked && turnOn(asked)"
      @change="asked && askAddress(asked.key)"
      @close="leaveQuestion"
    />
    <AddressDialog
      :row="moved"
      :base-url="pages.baseUrl"
      :busy="busy"
      :error="code"
      @save="(slug) => moved && saveAddress(moved, slug)"
      @close="leaveAddress"
    />
  </div>
</template>

<style scoped>
.pages {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.pages__first {
  display: grid;
  gap: var(--space-3);
}

.pages__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.pages__list > li + li {
  border-top: 1px solid var(--color-line);
}

.pages__setting {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
}

.pages__title {
  font-size: var(--text-md);
}

.pages__select {
  max-inline-size: 100%;
}
</style>
