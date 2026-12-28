<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { StatusPages } from '@tasuke/sdk';
import { useMonitoringAction } from '../../../composables/useMonitoring';
import type { StatusPagesActions } from '../../../composables/useStatusPages';
import { problemMessageKey } from '../../../utils/problem';
import { browserTimeZone, timeZoneChoices } from '../../../utils/products';
import { addressOf, allComponentsWords, componentsWords, countsLine, statusPageRows, zoneWords } from '../../../utils/status-pages';
import type { StatusPageAddress, StatusPageRow } from '../../../utils/status-pages';
import { pushToast } from '../../../utils/toasts';
import ConfigDialog from '../../config/ConfigDialog.vue';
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

/** What is about to be public, and the page whose address changes: this one is reached from its row or from the question of the other, where it comes back. */
const asking = ref<string>();
const moving = ref<string>();
const rowOf = (key: string | undefined): StatusPageRow | undefined => rows.value.find((row) => row.key === key);
/** The components without a group, which join the general page. */
const UNGROUPED = 'ungrouped';
/** Somebody else may settle meanwhile what is asked: then it is not asked any more, nor again by itself once they undo it. */
const pending = computed(() => {
  const { general, ungrouped } = props.pages;
  return asking.value === UNGROUPED ? general.on && !ungrouped.shown && ungrouped.components.length > 0 : rowOf(asking.value)?.page.on === false;
});
watch(pending, (still) => {
  if (!still) asking.value = undefined;
});
const moved = computed(() => rowOf(moving.value));
const asked = computed(() => (moved.value === undefined ? rowOf(asking.value) : undefined));
const joining = computed(() => asking.value === UNGROUPED);
/** A refusal is said in the dialog that asked, and above the list when there is none, or its system is gone. */
const notice = computed(() => (code.value === undefined || asked.value !== undefined || moved.value !== undefined || joining.value ? undefined : t(problemMessageKey(code.value, (key) => te(key)))));

/** What the switch that was pressed is waiting for. */
const switching = ref<string>();
async function change(key: string, action: () => Promise<void>): Promise<void> {
  if (busy.value) return;
  switching.value = key;
  await run(action);
  switching.value = undefined;
}
function ask(key: string): void {
  if (busy.value) return;
  reset();
  asking.value = key;
}
function toggle({ key, page }: StatusPageRow): void {
  if (page.on) return void change(key, () => props.actions.turn(key, false));
  ask(key);
}
/** They have no page of their own: while the general one is off, nobody sees them yet, and turning it on asks. */
function toggleUngrouped(): void {
  const { general, ungrouped } = props.pages;
  if (ungrouped.shown || !general.on) return void change(UNGROUPED, () => props.actions.configure({ showsUngrouped: !ungrouped.shown }));
  ask(UNGROUPED);
}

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
async function join(): Promise<void> {
  if (!(await run(() => props.actions.configure({ showsUngrouped: true })))) return;
  asking.value = undefined;
  pushToast({ kind: 'success', message: copy('toast.ungroupedShown') });
}
function askAddress(key: string): void {
  reset();
  moving.value = key;
}
async function saveAddress({ key, page }: StatusPageRow, address: StatusPageAddress): Promise<void> {
  const now = addressOf(page);
  if (address.domain !== now.domain || address.slug !== now.slug) {
    if (!(await run(() => props.actions.move(key, address)))) return;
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

/** With a monitoring connected the bars are recommended: what fails is told without waiting for somebody to notice it, so they leave little out. It is advice for who chooses. */
type History = StatusPages['history'];
const advised = computed(() => props.administers && props.pages.monitored);
const histories = computed<Array<{ value: History; label: string }>>(() => [
  { value: 'BARS', label: copy(advised.value ? 'history.barsRecommended' : 'history.bars') },
  { value: 'LIST', label: copy('history.list') },
]);
async function chooseHistory(value: string): Promise<void> {
  const history = value as History;
  if (await run(() => props.actions.configure({ history }))) pushToast({ kind: 'success', message: copy(history === 'BARS' ? 'toast.barsShown' : 'toast.listShown') });
}

/** What all the pages share, each with how it is now and what else it may be. */
const settings = computed(() => [
  { key: 'zone', title: copy('zone.title'), line: copy('zone.line', { zone: zoneWords(zone.value, locale.value) }), value: zone.value, options: zones.value, choose: chooseZone },
  { key: 'history', title: copy('history.title'), line: copy(advised.value ? 'history.monitored' : 'history.line'), value: props.pages.history, options: histories.value, choose: chooseHistory },
]);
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
      <div class="cfg-card pages__shared">
        <section
          v-for="{ key, title, line, value, options, choose } in settings"
          :key="key"
          class="pages__setting"
          :data-part="key"
        >
          <div>
            <h2 class="pages__title">
              {{ title }}
            </h2>
            <p class="cfg-muted">
              {{ line }}
            </p>
          </div>
          <UiSelect
            v-if="administers"
            class="pages__select"
            :label="title"
            hide-label
            controlled
            :model-value="value"
            :options="options"
            @update:model-value="choose"
          />
          <span v-else>{{ options.find((option) => option.value === value)?.label }}</span>
        </section>
      </div>
      <UiNotice
        tone="info"
        silent
      >
        {{ copy('sameInstallation') }}
      </UiNotice>
    </template>

    <TurnOnDialog
      :row="asked"
      :general-on="pages.general.on"
      :busy="busy"
      :error="code"
      @submit="asked && turnOn(asked)"
      @change="asked && askAddress(asked.key)"
      @close="leaveQuestion"
    />
    <ConfigDialog
      :open="joining"
      :title="copy('ungrouped.ask')"
      :submit-label="copy('ungrouped.show')"
      :busy="busy"
      :error="code"
      @submit="join"
      @close="leaveQuestion"
    >
      <p data-part="joining">
        {{ copy('ungrouped.becomesPublic', { components: allComponentsWords(pages.ungrouped.components, locale) }) }}
      </p>
    </ConfigDialog>
    <AddressDialog
      :row="moved"
      :rows="rows"
      :domains="pages.domains"
      :base-url="pages.baseUrl"
      :busy="busy"
      :error="code"
      @save="(address) => moved && saveAddress(moved, address)"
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

.pages__shared {
  padding: 0;
}

.pages__setting + .pages__setting {
  border-top: 1px solid var(--color-line);
}

.pages__setting {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-4);
  padding: var(--space-3) var(--space-5);
}

/* Beside the names of the list above, and as one of them. */
.pages__title {
  font: inherit;
  font-weight: 600;
}

.pages__select {
  inline-size: min(20rem, 100%);
}

.pages__select :deep(.field__control) {
  inline-size: 100%;
}

@media (max-width: 47.99rem) {
  .pages__setting {
    padding: var(--space-3) var(--space-4);
  }

  .pages__select {
    inline-size: 100%;
  }
}
</style>
