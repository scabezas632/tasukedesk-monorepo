<script setup lang="ts">
import { computed, useId } from 'vue';
import type { AgentPreferences } from '@tasuke/sdk';
import InboxDensityPreview from './InboxDensityPreview.vue';
import InboxLayoutPreview from './InboxLayoutPreview.vue';
import ProfileCard from './ProfileCard.vue';
import ProfileFieldError from './ProfileFieldError.vue';
import UiOptionCards from '../ui/UiOptionCards.vue';
import UiSelect from '../ui/UiSelect.vue';
import { SLA_TIME_FORMATS } from '../../utils/sla-time-format';

type Key = Exclude<keyof AgentPreferences, 'notifications'>;

/**
 * ADR-0102 §5: the agent's own preferences, kept in their account. Each change is saved at once (`save` with the words of the status line); a refused one comes back as an
 * error under its field with a retry, its value put back. Density and layout are visual, so they are option cards with a preview (DESIGN.md); the rest are selects. This card
 * only stores them: the panel follows them in T7 (the theme and the language of the rail keep their own copy meanwhile).
 * `desk` false leaves out the ones about tickets, for who only has Dojo (ADR-0170 §9).
 */
const props = withDefaults(defineProps<{ desk?: boolean; preferences: AgentPreferences; errors: Readonly<Record<string, string | undefined>>; status?: string | undefined; views: ReadonlyArray<{ readonly value: string; readonly label: string }>; timeZones: readonly string[]; browserZone: string }>(), { desk: true, status: undefined });
const emit = defineEmits<{ save: [key: Key, value: AgentPreferences[Key], said: string]; retry: [field: string] }>();
const { t } = useI18n();
const slaHint = `sla-hint-${useId()}`;
const slaTimeHint = `sla-time-hint-${useId()}`;

/** `''` stands for «not chosen» (`null`) in a select. */
const NONE = '';
const themeOptions = computed(() => (['system', 'light', 'dark'] as const).map((value) => ({ value, label: t(`profile.preferences.themes.${value}`) })));
const localeOptions = computed(() => [{ value: NONE, label: t('profile.preferences.localeBrowser') }, ...(['es', 'en'] as const).map((value) => ({ value, label: t(`profile.preferences.locales.${value}`) }))]);
const zoneOptions = computed(() => {
  const zones = props.preferences.timeZone !== null && !props.timeZones.includes(props.preferences.timeZone) ? [props.preferences.timeZone, ...props.timeZones] : props.timeZones;
  return [{ value: NONE, label: t('profile.preferences.timeZoneBrowser', { zone: props.browserZone }) }, ...zones.map((zone) => ({ value: zone, label: zone.replaceAll('_', ' ') }))];
});
const slaTimeOptions = computed(() => SLA_TIME_FORMATS.map((value) => ({ value, label: t(`profile.preferences.slaTimeFormats.${value}`) })));
const viewOptions = computed(() => [{ value: NONE, label: t('profile.preferences.initialDefault') }, ...props.views]);
const densityOptions = computed(() => (['comfortable', 'compact'] as const).map((value) => ({ value, label: t(`profile.preferences.density.${value}`), hint: t(`profile.preferences.density.${value}Hint`) })));
const layoutOptions = computed(() => (['table', 'kanban'] as const).map((value) => ({ value, label: t(`profile.preferences.layout.${value}`), hint: t(`profile.preferences.layout.${value}Hint`) })));

const labelOf = (options: ReadonlyArray<{ value: string; label: string }>, value: string): string => options.find((option) => option.value === value)?.label ?? value;
const saidOf = (field: string, value: string): string => t('profile.saved', { field, value });

function choose<K extends Key>(key: K, value: AgentPreferences[K], field: string, words: string): void {
  if (props.preferences[key] === value) return;
  emit('save', key, value, saidOf(field, words));
}
const nullable = (value: string): string | null => (value === NONE ? null : value);
</script>

<template>
  <ProfileCard
    part="preferences"
    :title="t('profile.preferences.title')"
    :purpose="t('profile.preferences.purpose')"
    :status="status"
  >
    <div class="preferences">
      <div v-if="desk">
        <UiOptionCards
          name="inbox-density"
          :legend="t('profile.preferences.density.legend')"
          :model-value="preferences.inboxDensity"
          :options="densityOptions"
          data-part="density"
          @update:model-value="(value) => choose('inboxDensity', value, t('profile.preferences.density.legend'), labelOf(densityOptions, value))"
        >
          <template #preview="{ option }">
            <InboxDensityPreview :density="option.value" />
          </template>
        </UiOptionCards>
        <ProfileFieldError
          :code="errors.inboxDensity"
          @retry="emit('retry', 'inboxDensity')"
        />
      </div>
      <div v-if="desk">
        <UiOptionCards
          name="inbox-layout"
          :legend="t('profile.preferences.layout.legend')"
          :model-value="preferences.inboxLayout"
          :options="layoutOptions"
          data-part="layout"
          @update:model-value="(value) => choose('inboxLayout', value, t('profile.preferences.layout.legend'), labelOf(layoutOptions, value))"
        >
          <template #preview="{ option }">
            <InboxLayoutPreview :layout="option.value" />
          </template>
        </UiOptionCards>
        <ProfileFieldError
          :code="errors.inboxLayout"
          @retry="emit('retry', 'inboxLayout')"
        />
      </div>
      <div class="preferences__selects">
        <div data-part="theme">
          <UiSelect
            controlled
            :label="t('profile.preferences.theme')"
            :model-value="preferences.theme"
            :options="themeOptions"
            @update:model-value="(value) => choose('theme', value as AgentPreferences['theme'], t('profile.preferences.theme'), labelOf(themeOptions, value))"
          />
          <ProfileFieldError
            :code="errors.theme"
            @retry="emit('retry', 'theme')"
          />
        </div>
        <div data-part="locale">
          <UiSelect
            controlled
            :label="t('profile.preferences.locale')"
            :model-value="preferences.locale ?? NONE"
            :options="localeOptions"
            @update:model-value="(value) => choose('locale', nullable(value) as AgentPreferences['locale'], t('profile.preferences.locale'), labelOf(localeOptions, value))"
          />
          <ProfileFieldError
            :code="errors.locale"
            @retry="emit('retry', 'locale')"
          />
        </div>
        <div data-part="time-zone">
          <UiSelect
            controlled
            :label="t('profile.preferences.timeZone')"
            :model-value="preferences.timeZone ?? NONE"
            :options="zoneOptions"
            :described-by="desk ? slaHint : undefined"
            @update:model-value="(value) => choose('timeZone', nullable(value), t('profile.preferences.timeZone'), labelOf(zoneOptions, value))"
          />
          <p
            v-if="desk"
            :id="slaHint"
            class="preferences__hint"
          >
            {{ t('profile.preferences.slaHint') }}
          </p>
          <ProfileFieldError
            :code="errors.timeZone"
            @retry="emit('retry', 'timeZone')"
          />
        </div>
        <div
          v-if="desk"
          data-part="initial-view"
        >
          <UiSelect
            controlled
            :label="t('profile.preferences.initialView')"
            :model-value="preferences.initialView ?? NONE"
            :options="viewOptions"
            @update:model-value="(value) => choose('initialView', nullable(value), t('profile.preferences.initialView'), labelOf(viewOptions, value))"
          />
          <ProfileFieldError
            :code="errors.initialView"
            @retry="emit('retry', 'initialView')"
          />
        </div>
        <div
          v-if="desk"
          data-part="sla-time-format"
        >
          <UiSelect
            controlled
            :label="t('profile.preferences.slaTimeFormat')"
            :model-value="preferences.slaTimeFormat"
            :options="slaTimeOptions"
            :described-by="slaTimeHint"
            @update:model-value="(value) => choose('slaTimeFormat', value as AgentPreferences['slaTimeFormat'], t('profile.preferences.slaTimeFormat'), labelOf(slaTimeOptions, value))"
          />
          <p
            :id="slaTimeHint"
            class="preferences__hint"
          >
            {{ t('profile.preferences.slaTimeHint') }}
          </p>
          <ProfileFieldError
            :code="errors.slaTimeFormat"
            @retry="emit('retry', 'slaTimeFormat')"
          />
        </div>
      </div>
    </div>
  </ProfileCard>
</template>

<style scoped>
.preferences {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}

.preferences__selects {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: var(--space-4) var(--space-5);
}

.preferences__selects :deep(select) {
  width: 100%;
}

.preferences__hint {
  margin: var(--space-1) 0 0;
  font-size: var(--text-xs);
  color: var(--color-ink-muted);
}

@media (width < 48rem) {
  .preferences__selects {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
