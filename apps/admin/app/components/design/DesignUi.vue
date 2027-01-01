<script setup lang="ts">
import { computed, ref } from 'vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiChip from '../ui/UiChip.vue';
import UiColorField from '../ui/UiColorField.vue';
import UiDateRange from '../ui/UiDateRange.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiRangeCalendar from '../ui/UiRangeCalendar.vue';
import UiFieldHelp from '../ui/UiFieldHelp.vue';
import UiIcon from '../ui/UiIcon.vue';
import type { IconName } from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiMenu from '../ui/UiMenu.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import UiMultiSelect from '../ui/UiMultiSelect.vue';
import UiSelect from '../ui/UiSelect.vue';
import { agentMark, priorityMark, statusMark } from '../../utils/select-marks';
import UiResizeHandle from '../ui/UiResizeHandle.vue';
import UiSortHeader from '../ui/UiSortHeader.vue';
import UiSwitch from '../ui/UiSwitch.vue';
import UiState from '../ui/UiState.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiTabs from '../ui/UiTabs.vue';
import UiOptionCards from '../ui/UiOptionCards.vue';
import InboxDensityPreview from '../profile/InboxDensityPreview.vue';
import { pushToast } from '../../utils/toasts';
import DesignRow from './DesignRow.vue';
import DesignSection from './DesignSection.vue';
import DesignSpecimen from './DesignSpecimen.vue';

/**
 * The Ui components, each with its variants and states. Every new Ui component gets a section here (and its entry in sections.ts): the catalog is how the panel keeps one vocabulary.
 * Controls are live, so a specimen can be pressed, typed in and tabbed through.
 */
const { t } = useI18n();

const text = ref('');
const filled = ref('Constructora Andes');
const note = ref('');
const address = ref('obras');
const select = ref('');
const chosen = ref('billing');
const checks = ref({ on: true, off: false });
const colors = ref({ plain: '#1e3a8a', hinted: '#1E3A8A', passing: '#111827', failing: '#c9cdd6', wrong: '#c9cdd6' });
const switches = ref({ on: true, off: false, row: true });
const density = ref<'comfortable' | 'compact'>('comfortable');
const densityOptions = computed(() => [
  { value: 'comfortable' as const, label: t('design.optionCards.a'), hint: t('design.optionCards.aHint') },
  { value: 'compact' as const, label: t('design.optionCards.b'), hint: t('design.optionCards.bHint') },
]);
const many = ref({ none: [] as string[], one: ['billing'], several: ['access', 'billing'], full: ['access', 'billing'] });
const tab = ref('one');
const dialogOpen = ref(false);
const sheetOpen = ref(false);
const doneOpen = ref(false);
const sort = ref<'ascending' | 'descending' | 'none'>('descending');

const menus = ref({ inline: true, floating: true });
/** Fixed days, so the pictures of the catalog do not move with the date; today is 9 December 2026 in them. */
const ranges = ref({ empty: {}, calendarEmpty: {}, calendar: { start: '2026-12-01', end: '2026-12-09' }, complete: { start: '2026-12-01', end: '2026-12-09' }, onward: { start: '2026-12-01' }, toToday: { start: '2026-11-15' }, bar: { start: '2026-12-01' }, wrong: { start: '2025-01-01' } });

/** Computed, so the words follow the language the catalog is switched to. */
const options = computed(() => [
  { value: 'access', label: t('design.options.access') },
  { value: 'billing', label: t('design.options.billing') },
  { value: 'certificates', label: t('design.options.certificates') },
]);
/** The same list with an option that cannot be chosen: shown, not offered. */
const withDisabled = computed(() => options.value.map((option) => (option.value === 'certificates' ? { ...option, disabled: true } : option)));
const markedStatus = ref('open');
const markedPriority = ref('NORMAL');
const markedAssignee = ref('grace');
const statusOptions = computed(() => [
  { value: 'open', label: t('tickets.category.OPEN'), mark: statusMark('OPEN') },
  { value: 'waiting', label: t('tickets.category.WAITING_CUSTOMER'), mark: statusMark('WAITING_CUSTOMER') },
  { value: 'long', label: t('design.select.long'), mark: statusMark('ON_HOLD') },
  { value: 'solved', label: t('design.select.refused'), mark: statusMark('SOLVED'), disabled: true },
]);
const groupedStatus = ref('open-0');
const groupedOptions = computed(() =>
  (['NEW', 'OPEN'] as const).flatMap((category) =>
    ['a', 'b'].map((letter, index) => ({ value: `${category.toLowerCase()}-${String(index)}`, label: `${t('design.select.status')} ${letter.toUpperCase()}`, mark: statusMark(category), group: t(`tickets.category.${category}`) })),
  ),
);
const priorityOptions = computed(() => ['URGENT', 'HIGH', 'NORMAL', 'LOW'].map((value) => ({ value, label: t(`tickets.priority.${value}`), mark: priorityMark(value) })));
const assigneeOptions = computed(() => [
  { value: '', label: t('design.select.unassigned'), mark: agentMark(undefined) },
  // Demo agent ids, picked so the two wear two of the eight tones (ADR-0102 §2.6).
  { value: 'grace', label: 'Grace Hopper', mark: agentMark('Grace Hopper', { agentId: 'grace-hopper' }) },
  { value: 'ada', label: 'Ada Lovelace', mark: agentMark('Ada Lovelace', { agentId: 'ada-lovelace' }) },
]);
const tabs = computed(() => [
  { id: 'one', label: t('design.tabs.one') },
  { id: 'two', label: t('design.tabs.two') },
  { id: 'three', label: t('design.tabs.three') },
]);

/** Typed over every icon name: an icon added to UiIcon without a place here fails the type check. */
const ICONS: Record<IconName, true> = {
  inbox: true, book: true, captions: true, user: true, unassigned: true, trash: true, search: true, 'chevron-down': true, 'chevron-up': true, 'chevron-left': true, 'chevron-right': true, calendar: true, 'arrow-up': true, 'arrow-down': true, 'arrow-left': true, 'arrow-right': true, x: true, menu: true, refresh: true, check: true, box: true,
  chart: true, pulse: true, sliders: true, shield: true, note: true, split: true, merge: true, edit: true, clock: true, logout: true, info: true, swap: true, bell: true, funnel: true, 'swap-user': true,
  'triangle-alert': true, 'octagon-x': true, plus: true, minus: true, bold: true, italic: true, underline: true, strike: true, 'bullet-list': true,
  'ordered-list': true, route: true, heading: true, quote: true, code: true, 'code-block': true, link: true, smile: true, image: true, paperclip: true, 'image-text': true, expand: true, reduce: true, more: true, message: true, mail: true, send: true, sparkle: true, plug: true, globe: true, brush: true, copy: true, external: true,
  table: true, lightbulb: true, video: true, play: true, pause: true, sound: true, volume: true, muted: true, subtitles: true, gear: true, 'full-screen': true, 'leave-full-screen': true, grid: true, award: true, eye: true, horn: true, wrench: true, people: true, hand: true,
};
const iconNames = Object.keys(ICONS) as IconName[];
const cycle = (): void => {
  sort.value = sort.value === 'descending' ? 'ascending' : sort.value === 'ascending' ? 'none' : 'descending';
};
</script>

<template>
  <DesignSection id="ui-button">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.action')"><UiButton variant="action">{{ t('design.button.label') }}</UiButton></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.secondary')"><UiButton variant="secondary">{{ t('design.button.label') }}</UiButton></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.quiet')"><UiButton variant="quiet">{{ t('design.button.label') }}</UiButton></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.link')"><UiButton variant="link">{{ t('design.button.label') }}</UiButton></DesignSpecimen>
    </DesignRow>
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.busy')"><UiButton busy>{{ t('design.button.label') }}</UiButton></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.disabled')">
        <UiButton disabled>{{ t('design.button.label') }}</UiButton>
        <UiButton
          variant="secondary"
          disabled
        >{{ t('design.button.label') }}</UiButton>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.blocked')">
        <UiButton
          blocked
          :blocked-reason="t('design.button.blockedReason')"
        >{{ t('design.button.blocked') }}</UiButton>
      </DesignSpecimen>
    </DesignRow>
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.iconButton')">
        <UiButton
          variant="icon"
          :aria-label="t('design.button.iconLabel')"
        ><UiIcon name="x" /></UiButton>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.railButton')">
        <div class="rail-stage"><UiButton variant="rail">{{ t('design.button.railLabel') }}</UiButton></div>
      </DesignSpecimen>
    </DesignRow>
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.linkForm')">
        <UiButton
          href="#ui-button"
          data-part="link-form"
        >{{ t('auth.login.continueWith', { provider: 'Google Workspace' }) }}</UiButton>
        <UiButton
          href="#ui-button"
          variant="secondary"
          data-part="link-form"
        >{{ t('auth.login.continueWith', { provider: 'Okta' }) }}</UiButton>
      </DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-input">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.default')"><UiInput
        v-model="text"
        :label="t('design.input.label')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.withHint')"><UiInput
        v-model="filled"
        :label="t('design.input.label')"
        :hint="t('design.input.hint')"
        required
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.withError')"><UiInput
        v-model="text"
        :label="t('design.input.label')"
        :error="t('design.input.error')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.hiddenLabel')"><UiInput
        v-model="filled"
        :label="t('design.input.label')"
        hide-label
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.multiline')"><UiInput
        v-model="note"
        :label="t('design.input.noteLabel')"
        multiline
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.withPrefix')"><UiInput
        v-model="address"
        :label="t('design.input.prefixed')"
        :prefix="t('design.input.prefix')"
      /></DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-color-field">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.default')"><UiColorField
        v-model="colors.plain"
        :label="t('design.colorField.label')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.withHint')"><UiColorField
        v-model="colors.hinted"
        :label="t('design.colorField.label')"
        :hint="t('design.colorField.hint')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.passes')"><UiColorField
        v-model="colors.passing"
        :label="t('design.colorField.label')"
        :state="{ kind: 'pass', text: t('design.colorField.pass') }"
      /></DesignSpecimen>
    </DesignRow>
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.withSuggestion')"><UiColorField
        v-model="colors.failing"
        :label="t('design.colorField.edgeLabel')"
        :state="colors.failing === '#8d95a8' ? { kind: 'pass', text: t('design.colorField.pass') } : { kind: 'warn', text: t('design.colorField.warn') }"
        :suggestion="colors.failing === '#8d95a8' ? undefined : '#8d95a8'"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.withError')"><UiColorField
        v-model="colors.wrong"
        :label="t('design.colorField.edgeLabel')"
        :error="t('design.colorField.error')"
      /></DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-select">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.withPlaceholder')"><UiSelect
        v-model="select"
        :label="t('design.select.label')"
        :options="options"
        :placeholder="t('design.select.placeholder')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.chosen')"><UiSelect
        v-model="chosen"
        :label="t('design.select.label')"
        :options="options"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.compact')"><UiSelect
        v-model="chosen"
        :label="t('design.select.label')"
        :options="options"
        compact
        hide-label
      /></DesignSpecimen>
    </DesignRow>
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.disabledOption')"><UiSelect
        v-model="chosen"
        :label="t('design.select.label')"
        :options="withDisabled"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.disabled')"><UiSelect
        v-model="chosen"
        :label="t('design.select.label')"
        :options="options"
        disabled
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.withError')"><UiSelect
        v-model="select"
        :label="t('design.select.label')"
        :options="options"
        :placeholder="t('design.select.placeholder')"
        :hint="t('design.select.help')"
        :error="t('design.select.error')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.describedBy')">
        <UiSelect
          v-model="chosen"
          :label="t('design.select.label')"
          :options="withDisabled"
          described-by="design-select-help"
        />
        <p
          id="design-select-help"
          class="help"
        >
          {{ t('design.select.help') }}
        </p>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.controlled')">
        <div data-design-controlled>
          <UiSelect
            model-value="billing"
            :label="t('design.select.label')"
            :options="options"
            controlled
          />
        </div>
      </DesignSpecimen>
    </DesignRow>
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.markSeal')"><UiSelect
        v-model="markedStatus"
        :label="t('design.select.status')"
        :options="statusOptions"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.grouped')"><UiSelect
        v-model="groupedStatus"
        :label="t('design.select.status')"
        :options="groupedOptions"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.markTape')"><UiSelect
        v-model="markedPriority"
        :label="t('design.select.priority')"
        :options="priorityOptions"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.markInitials')"><UiSelect
        v-model="markedAssignee"
        :label="t('design.select.assignee')"
        :options="assigneeOptions"
      /></DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-multi-select">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.empty')"><UiMultiSelect
        v-model="many.none"
        :label="t('design.select.label')"
        :options="options"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.chosen')"><UiMultiSelect
        v-model="many.one"
        :label="t('design.select.label')"
        :options="options"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.severalChosen')"><UiMultiSelect
        v-model="many.several"
        :label="t('design.select.label')"
        :options="options"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.maxReached')"><UiMultiSelect
        v-model="many.full"
        :label="t('design.select.label')"
        :options="options"
        :max="2"
      /></DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-date-range">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.empty')"><UiDateRange
        v-model="ranges.empty"
        :label="t('design.dateRange.label')"
        today="2026-12-09"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.chosen')"><UiDateRange
        v-model="ranges.complete"
        :label="t('design.dateRange.label')"
        today="2026-12-09"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.rangeOnward')"><UiDateRange
        v-model="ranges.onward"
        :label="t('design.dateRange.label')"
        today="2026-12-09"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.rangeToToday')"><UiDateRange
        v-model="ranges.toToday"
        :label="t('design.dateRange.label')"
        open-end="today"
        :clearable="false"
        max="2026-12-09"
        today="2026-12-09"
        :hint="t('design.dateRange.hint')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.rangeInBar')"><UiDateRange
        v-model="ranges.bar"
        :label="t('design.dateRange.filter')"
        hide-label
        today="2026-12-09"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.withError')"><UiDateRange
        v-model="ranges.wrong"
        :label="t('design.dateRange.label')"
        open-end="today"
        :clearable="false"
        today="2026-12-09"
        :error="t('design.dateRange.error')"
      /></DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-range-calendar">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.empty')"><UiRangeCalendar
        v-model="ranges.calendarEmpty"
        role="group"
        :label="t('design.dateRange.label')"
        today="2026-12-09"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.chosen')"><UiRangeCalendar
        v-model="ranges.calendar"
        role="group"
        :label="t('design.dateRange.label')"
        today="2026-12-09"
      /></DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-checkbox">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.checked')"><UiCheckbox
        v-model="checks.on"
        :label="t('design.checkbox.label')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.unchecked')"><UiCheckbox
        v-model="checks.off"
        :label="t('design.checkbox.label')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.disabled')"><UiCheckbox
        :model-value="true"
        disabled
        :label="t('design.checkbox.label')"
      /></DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-switch">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.switchOn')"><UiSwitch
        v-model="switches.on"
        :label="t('design.switch.label')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.switchOff')"><UiSwitch
        v-model="switches.off"
        :label="t('design.switch.sealLabel')"
        :hint="t('design.switch.hint')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.switchRow')"><UiSwitch
        v-model="switches.row"
        :label="t('design.switch.rowLabel')"
        :state="switches.row ? t('design.switch.rowOn') : t('design.switch.rowOff')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.switchBusy')"><UiSwitch
        :model-value="false"
        busy
        :label="t('design.switch.rowLabel')"
        :state="t('design.switch.rowOff')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.disabled')"><UiSwitch
        :model-value="true"
        disabled
        :label="t('design.switch.label')"
      /></DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-option-cards">
    <DesignSpecimen :caption="t('design.caption.checked')">
      <UiOptionCards
        v-model="density"
        name="design-density"
        :legend="t('design.optionCards.legend')"
        :options="densityOptions"
      >
        <template #preview="{ option }">
          <InboxDensityPreview :density="option.value" />
        </template>
      </UiOptionCards>
    </DesignSpecimen>
    <DesignSpecimen :caption="t('design.caption.stacked')">
      <UiOptionCards
        v-model="density"
        stacked
        name="design-density-stacked"
        :legend="t('design.optionCards.legend')"
        :options="densityOptions"
      >
        <template #lead>
          <UiIcon name="inbox" />
        </template>
      </UiOptionCards>
    </DesignSpecimen>
  </DesignSection>

  <DesignSection id="ui-dialog">
    <DesignSpecimen :caption="t('design.caption.open')">
      <UiButton
        variant="secondary"
        @click="dialogOpen = true"
      >{{ t('design.dialog.open') }}</UiButton>
      <UiButton
        variant="secondary"
        @click="sheetOpen = true"
      >{{ t('design.dialog.openSheet') }}</UiButton>
      <UiButton
        variant="secondary"
        @click="doneOpen = true"
      >{{ t('design.dialog.openDone') }}</UiButton>
    </DesignSpecimen>
    <UiDialog
      :open="dialogOpen"
      :title="t('design.dialog.title')"
      @close="dialogOpen = false"
    >
      <p>{{ t('design.dialog.body') }}</p>
      <UiInput
        v-model="text"
        :label="t('design.input.label')"
      />
      <template #footer>
        <UiButton
          variant="quiet"
          @click="dialogOpen = false"
        >{{ t('common.cancel') }}</UiButton>
        <UiButton @click="dialogOpen = false">{{ t('common.save') }}</UiButton>
      </template>
    </UiDialog>
    <UiDialog
      :open="sheetOpen"
      :title="t('design.dialog.title')"
      sheet
      @close="sheetOpen = false"
    >
      <p
        v-for="line in 24"
        :key="line"
      >{{ t('design.dialog.body') }}</p>
      <template #footer>
        <UiButton @click="sheetOpen = false">{{ t('common.save') }}</UiButton>
      </template>
    </UiDialog>
    <UiDialog
      :open="doneOpen"
      :title="t('design.dialog.title')"
      done
      @close="doneOpen = false"
    >
      <p>{{ t('design.dialog.body') }}</p>
      <template #footer>
        <UiButton @click="doneOpen = false">{{ t('common.close') }}</UiButton>
      </template>
    </UiDialog>
  </DesignSection>

  <DesignSection id="ui-tabs">
    <DesignSpecimen :caption="t('design.caption.tabs')">
      <div class="tabs">
        <UiTabs
          v-model="tab"
          :tabs="tabs"
          :label="t('design.tabs.label')"
        />
        <p>{{ t(`design.tabs.panel.${tab}`) }}</p>
      </div>
    </DesignSpecimen>
  </DesignSection>

  <DesignSection id="ui-resize-handle">
    <DesignSpecimen :caption="t('design.caption.resize')">
      <div class="resizable">
        <p class="resizable__content">
          {{ t('design.resize.content') }}
        </p>
        <UiResizeHandle
          class="resizable__handle"
          name="design"
          controls="design-resizable-panel"
          :min="10"
        />
        <aside
          id="design-resizable-panel"
          class="resizable__panel"
        >
          {{ t('design.resize.panel') }}
        </aside>
      </div>
    </DesignSpecimen>
  </DesignSection>

  <DesignSection id="ui-field-help">
    <DesignSpecimen :caption="t('design.caption.withHelp')">
      <UiInput
        v-model="text"
        :label="t('design.input.label')"
      >
        <template #help>
          <UiFieldHelp
            :label="t('design.fieldHelp.label')"
            :text="t('design.fieldHelp.text')"
          />
        </template>
      </UiInput>
    </DesignSpecimen>
    <DesignSpecimen :caption="t('design.caption.helpWord')">
      <div class="help-bar">
        <UiFieldHelp
          :label="t('design.fieldHelp.wordLabel')"
          :text="t('design.fieldHelp.text')"
          word
        />
      </div>
    </DesignSpecimen>
  </DesignSection>

  <DesignSection id="ui-state">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.loading')"><UiState
        kind="loading"
        :title="t('common.loading')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.empty')"><UiState
        kind="empty"
        :title="t('design.state.emptyTitle')"
        :description="t('design.state.emptyText')"
      /></DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.error')">
        <UiState
          kind="error"
          code="CONCURRENT_MODIFICATION"
          :title="t('design.state.errorTitle')"
        >
          <template #actions>
            <UiButton variant="secondary">{{ t('common.retry') }}</UiButton>
          </template>
        </UiState>
      </DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-notice">
    <DesignRow>
      <DesignSpecimen
        v-for="tone in (['info', 'warning', 'error', 'success', 'fact'] as const)"
        :key="tone"
        :caption="t(`design.notice.tone.${tone}`)"
      >
        <UiNotice
          :tone="tone"
          silent
          :data-tone="tone"
        >
          {{ t(`design.notice.text.${tone}`) }}
        </UiNotice>
      </DesignSpecimen>
    </DesignRow>
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.noticeTitled')">
        <UiNotice
          tone="warning"
          :title="t('design.notice.title')"
          silent
        >
          {{ t('design.notice.text.warning') }}
          <template #actions>
            <UiButton variant="secondary">{{ t('common.retry') }}</UiButton>
          </template>
        </UiNotice>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.compact')">
        <UiNotice
          tone="warning"
          compact
          silent
        >
          {{ t('design.notice.text.warning') }}
        </UiNotice>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.noticeFlush')">
        <UiNotice
          tone="warning"
          flush
          silent
        >
          {{ t('design.notice.text.warning') }}
        </UiNotice>
      </DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-icon">
    <DesignSpecimen :caption="t('design.caption.icons')">
      <ul class="icons">
        <li
          v-for="name in iconNames"
          :key="name"
          class="icons__item"
          :data-icon="name"
        >
          <UiIcon :name="name" />
          <code>{{ name }}</code>
        </li>
      </ul>
    </DesignSpecimen>
  </DesignSection>

  <DesignSection id="ui-sort-header">
    <DesignSpecimen :caption="t('design.caption.sort')">
      <table class="sorts">
        <thead>
          <tr>
            <UiSortHeader
              :label="t('design.sort.label')"
              :direction="sort"
              @sort="cycle"
            />
            <UiSortHeader
              :label="t('design.sort.other')"
              direction="none"
            />
          </tr>
        </thead>
        <tbody>
          <tr>
            <td>{{ t('design.sort.row') }}</td>
            <td>{{ t('design.sort.row') }}</td>
          </tr>
        </tbody>
      </table>
    </DesignSpecimen>
  </DesignSection>

  <DesignSection id="ui-toast">
    <DesignSpecimen :caption="t('design.caption.toast')">
      <UiButton
        variant="secondary"
        @click="pushToast({ kind: 'success', message: t('design.toast.successText') })"
      >{{ t('design.toast.success') }}</UiButton>
      <UiButton
        variant="secondary"
        @click="pushToast({ kind: 'info', message: t('design.toast.infoText') })"
      >{{ t('design.toast.info') }}</UiButton>
      <UiButton
        variant="secondary"
        @click="pushToast({ kind: 'error', message: t('design.toast.errorText') })"
      >{{ t('design.toast.error') }}</UiButton>
    </DesignSpecimen>
  </DesignSection>

  <DesignSection id="ui-chip">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.plain')">
        <ul class="chips"><UiChip>{{ t('design.chip.domain') }}</UiChip></ul>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.filter')">
        <ul class="chips"><UiChip :remove-label="t('design.chip.filterRemove')">{{ t('design.chip.filter') }}</UiChip></ul>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.withEdit')">
        <ul class="chips"><UiChip :edit-label="t('design.chip.editLabel')">{{ t('design.chip.domain') }}</UiChip></ul>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.withRemove')">
        <ul class="chips"><UiChip :remove-label="t('design.chip.removeLabel')">{{ t('design.chip.domain') }}</UiChip></ul>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.withBoth')">
        <ul class="chips">
          <UiChip
            :edit-label="t('design.chip.editLabel')"
            :remove-label="t('design.chip.removeLabel')"
          >{{ t('design.chip.domain') }}</UiChip>
        </ul>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.disabled')">
        <ul class="chips">
          <UiChip
            disabled
            :edit-label="t('design.chip.editLabel')"
            :remove-label="t('design.chip.removeLabel')"
          >{{ t('design.chip.domain') }}</UiChip>
        </ul>
      </DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-menu">
    <DesignRow>
      <DesignSpecimen :caption="t('design.caption.closed')">
        <UiMenu :label="t('design.menu.label')">
          <template #trigger>{{ t('design.menu.trigger') }}</template>
          <UiButton variant="quiet">{{ t('design.menu.view') }}</UiButton>
        </UiMenu>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.openInline')">
        <UiMenu
          v-model:open="menus.inline"
          :label="t('design.menu.label')"
        >
          <template #trigger>{{ t('design.menu.trigger') }}</template>
          <div class="items">
            <UiButton variant="quiet">{{ t('design.menu.view') }}</UiButton>
            <UiButton variant="quiet">{{ t('design.menu.rename') }}</UiButton>
          </div>
        </UiMenu>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.openFloating')">
        <div class="floating">
          <UiMenu
            v-model:open="menus.floating"
            floating
            :label="t('design.menu.label')"
          >
            <template #trigger>{{ t('design.menu.trigger') }}</template>
            <div class="items">
              <UiButton variant="quiet">{{ t('design.menu.view') }}</UiButton>
              <UiButton variant="quiet">{{ t('design.menu.rename') }}</UiButton>
            </div>
          </UiMenu>
        </div>
      </DesignSpecimen>
      <DesignSpecimen :caption="t('design.caption.withItems')">
        <UiMenu :label="t('design.menu.label')">
          <template #trigger>{{ t('design.menu.trigger') }}</template>
          <template #default="{ close }">
            <div class="items">
              <UiButton variant="quiet">{{ t('design.menu.view') }}</UiButton>
              <UiButton
                variant="quiet"
                disabled
              >{{ t('design.menu.rename') }}</UiButton>
              <UiButton
                variant="quiet"
                @click="close()"
              >{{ t('design.menu.close') }}</UiButton>
            </div>
          </template>
        </UiMenu>
      </DesignSpecimen>
    </DesignRow>
  </DesignSection>

  <DesignSection id="ui-state-tag">
    <DesignRow>
      <DesignSpecimen
        v-for="state in (['on', 'off', 'configured', 'unavailable'] as const)"
        :key="state"
        :caption="t(`common.stateTag.${state}`)"
      >
        <UiStateTag :state="state" />
      </DesignSpecimen>
    </DesignRow>
  </DesignSection>
</template>

<style scoped>
/* The frame a resizable panel needs: a grid whose last column is the panel, with the handle in the middle of the gap. */
.resizable {
  display: grid;
  grid-template-columns: minmax(0, 1fr) var(--panel-width, 14rem);
  gap: var(--space-4);
  width: 100%;
  min-height: 8rem;
}

.resizable__handle {
  --resize-offset: calc(var(--space-4) / -2);
  grid-row: 1;
  grid-column: 2;
}

.resizable__content,
.resizable__panel {
  grid-row: 1;
  padding: var(--space-3);
  margin: 0;
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.resizable__content {
  grid-column: 1;
}

.resizable__panel {
  grid-column: 2;
}

/* A bar with no label: what holds the toggletip is the row its text wraps under. */
.help-bar {
  display: flex;
  align-items: center;
}

.help {
  max-inline-size: 16rem;
  margin: var(--space-1) 0 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.rail-stage {
  padding: var(--space-3);
  background: var(--color-rail);
  border-radius: var(--radius-md);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.items {
  display: grid;
  justify-items: start;
  gap: var(--space-1);
  padding: var(--space-2);
}

.floating {
  min-block-size: 9rem; /* room for the panel that floats under the button */
  min-inline-size: 12rem;
}

.tabs {
  display: grid;
  gap: var(--space-3);
  width: 100%;
  min-width: 0;
}

.icons {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(100%, 7.5rem), 1fr));
  gap: var(--space-3);
  width: 100%;
  margin: 0;
  padding: 0;
  list-style: none;
}

.icons__item {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  font-size: var(--text-xs);
}

.icons__item code {
  overflow-wrap: anywhere;
}

.sorts {
  width: 100%;
  border-collapse: collapse;
}

.sorts td {
  padding: var(--space-2) var(--space-3);
  border-top: 1px solid var(--color-line);
}
</style>
