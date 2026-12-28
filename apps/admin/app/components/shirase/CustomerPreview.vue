<script setup lang="ts">
import { computed, ref } from 'vue';
import type { ServiceCatalog } from '@tasuke/sdk';
import { catalogEntries, onStatusPage, previewWidgets, scheduleOf, STAGE_ICONS, timeToday, worstImpact } from '../../utils/bulletins';
import type { DraftForm } from '../../utils/bulletins';
import { displayTimeZone } from '../../utils/format';
import { asSentence, windowWords } from '../../utils/maintenance';
import UiIcon from '../ui/UiIcon.vue';
import UiSelect from '../ui/UiSelect.vue';
import ImpactTag from './ImpactTag.vue';

/**
 * ADR-0173 §3, §4: «so the customer will see it», live. It draws the card of the widget, which the panel cannot import, with what the widget of the choice shows: only its
 * components, with their group when it shows more than one, and the time of the message (now), not the start. A maintenance is a quiet row there, drawn here opened: when it is and
 * its message. Who sees it comes from the catalog; the publish dialog asks the API again.
 */
const props = defineProps<{ catalog: ServiceCatalog; form: DraftForm; now: number }>();
const { t, locale } = useI18n();

const ids = computed(() => props.form.components.map((component) => component.componentId));
const widgets = computed(() => previewWidgets(props.catalog, ids.value));
const seeing = computed(() => widgets.value.filter((widget) => widget.componentIds.length > 0));
const notSeeing = computed(() => widgets.value.filter((widget) => widget.componentIds.length === 0));
const picked = ref('');
const widget = computed(() => seeing.value.find((candidate) => candidate.key === picked.value) ?? seeing.value[0]);
const widgetName = (name: string): string => t('shirase.components.widget', { name });
const options = computed(() => seeing.value.map((candidate) => ({ value: candidate.key, label: widgetName(candidate.name) })));

const shown = computed(() => {
  const visible = widget.value?.componentIds ?? ids.value;
  return catalogEntries(props.catalog).filter((entry) => visible.includes(entry.id));
});
const names = computed(() => shown.value.map((entry) => (widget.value?.multiGroup === true && entry.groupName !== null ? `${entry.groupName} · ${entry.name}` : entry.name)).join(', '));
const impact = computed(() => worstImpact(props.form.components.filter((component) => shown.value.some((entry) => entry.id === component.componentId))));

const planned = computed(() => props.form.kind === 'MAINTENANCE');
const when = computed(() =>
  planned.value
    ? asSentence(windowWords(scheduleOf(props.form.window, displayTimeZone()), { t, locale: locale.value, now: props.now })) || t('shirase.bulletins.editor.sample.planned')
    : timeToday(new Date(props.now).toISOString(), props.now, locale.value),
);

const note = computed(() => {
  if (ids.value.length === 0) return t('shirase.bulletins.editor.pickFirst');
  if (seeing.value.length === 0) return t(`shirase.bulletins.editor.${onStatusPage(props.catalog, props.form) ? 'onlyPage' : 'nobody'}`);
  if (notSeeing.value.length === 0) return undefined;
  const list = new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(notSeeing.value.map((candidate) => widgetName(candidate.name)));
  return t(notSeeing.value.length === 1 ? 'shirase.bulletins.editor.notSeenOne' : 'shirase.bulletins.editor.notSeenMany', { widgets: list });
});
</script>

<template>
  <section
    class="preview"
    data-part="preview"
  >
    <div class="preview__head">
      <h2>{{ t('shirase.bulletins.editor.preview') }}</h2>
      <UiSelect
        v-if="widget"
        :label="t('shirase.bulletins.editor.previewWidget')"
        hide-label
        compact
        :model-value="widget.key"
        :options="options"
        @update:model-value="(value) => (picked = value)"
      />
    </div>
    <div class="frame">
      <div class="frame__top">
        <p class="frame__brand">
          {{ t('shirase.bulletins.editor.sample.header') }}
        </p>
        <p class="frame__greeting">
          {{ t('shirase.bulletins.editor.sample.greeting') }}
        </p>
      </div>
      <div
        class="notice-card"
        :class="{ 'notice-card--planned': planned }"
      >
        <UiIcon
          v-if="planned"
          class="notice-card__mark"
          name="wrench"
        />
        <p
          v-else
          class="notice-card__line"
        >
          <ImpactTag
            v-if="impact"
            :state="impact"
          />
          <span class="notice-card__when">
            <UiIcon
              :name="STAGE_ICONS[form.stage]"
              :size="14"
            />{{ t(`shirase.bulletins.stage.${form.stage}`) }}<template v-if="when">, {{ when }}</template>
          </span>
        </p>
        <p class="notice-card__title">
          {{ form.title || t(`shirase.bulletins.editor.sample.titlePlaceholder.${form.kind}`) }}
        </p>
        <p
          v-if="planned"
          class="notice-card__names"
        >
          {{ when }}
        </p>
        <p
          v-if="names"
          class="notice-card__names"
        >
          {{ names }}
        </p>
        <p class="notice-card__text">
          {{ form.text || t('shirase.bulletins.editor.sample.textPlaceholder') }}
        </p>
        <!-- A drawing of the two ways on of the widget: nothing here is pressed. -->
        <p
          v-if="!planned"
          class="notice-card__actions"
          data-part="preview-actions"
          aria-hidden="true"
        >
          <span class="notice-card__affected">
            <UiIcon
              name="hand"
              :size="16"
            />{{ t('shirase.bulletins.editor.sample.affected') }}
          </span>
          <span class="notice-card__more">{{ t('shirase.bulletins.editor.sample.news') }}</span>
        </p>
      </div>
      <p
        class="frame__button"
        aria-hidden="true"
      >
        <UiIcon
          name="plus"
          :size="16"
        />{{ t('shirase.bulletins.editor.sample.newQuery') }}
      </p>
    </div>
    <p
      v-if="note"
      class="preview__note"
      role="status"
    >
      <UiIcon name="eye" />{{ note }}
    </p>
  </section>
</template>

<style scoped>
.preview {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.preview__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
}

.preview__head h2 {
  font-size: var(--text-base);
}

.frame {
  display: grid;
  gap: var(--space-3);
  overflow: hidden;
  padding-bottom: var(--space-3);
  background: var(--color-surface-sunken);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.frame__top {
  padding: var(--space-4) var(--space-4) var(--space-5);
  color: var(--color-rail-ink);
  background: var(--color-rail);
}

.frame__brand {
  font-weight: 700;
}

.frame__greeting {
  font-family: var(--font-title);
  font-size: var(--text-lg);
  font-weight: 800;
}

.notice-card {
  display: grid;
  gap: var(--space-1);
  margin: calc(var(--space-4) * -1) var(--space-3) 0;
  padding: var(--space-3);
  background: var(--color-warning-bg);
  border: 1px solid var(--color-warning-line);
  border-radius: var(--radius-card);
  overflow-wrap: anywhere;
}

/* The quiet row of a maintenance: its mark beside the words, on the ground of any other row. */
.notice-card--planned {
  grid-template-columns: auto minmax(0, 1fr);
  column-gap: var(--space-3);
  background: var(--color-surface);
  border-color: var(--color-line);
}

.notice-card--planned > * {
  grid-column: 2;
}

.notice-card--planned > .notice-card__mark {
  grid-area: 1 / 1;
  color: var(--color-ink-muted);
}

.notice-card__line,
.notice-card__when {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  font-size: var(--text-sm);
}

.notice-card__title {
  font-weight: 700;
}

.notice-card__names {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

/* As in the widget, a long message is cut on the card and read whole in its detail. */
.notice-card__text {
  display: -webkit-box;
  overflow: hidden;
  white-space: pre-line;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 5;
}

.notice-card__actions {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  margin-block-start: var(--space-1);
}

.notice-card__affected {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  padding: var(--space-2) var(--space-3);
  font-weight: 700;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
}

.notice-card__more {
  font-weight: 700;
  text-decoration: underline;
}

.frame__button {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  margin: 0 var(--space-3);
  padding: var(--space-2);
  font-weight: 700;
  color: var(--color-action-ink);
  background: var(--color-action);
  border-radius: var(--radius-md);
}

.preview__note {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-3);
  font-size: var(--text-sm);
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-sm);
}
</style>
