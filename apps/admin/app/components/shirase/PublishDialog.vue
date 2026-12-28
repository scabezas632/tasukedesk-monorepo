<script setup lang="ts">
import { computed } from 'vue';
import type { Bulletin } from '@tasuke/sdk';
import { companyNames } from '../../utils/bulletins';
import { formatWeekday } from '../../utils/format';
import { asSentence, unseenUntil, windowWords } from '../../utils/maintenance';
import { statusPageName } from '../../utils/status-pages';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0173 §2, §8: who will see the bulletin, as the API just answered it: every widget of the organization and what it shows of it, the public pages that are on, the companies
 * inside the widgets, and when, for a maintenance. There is no undo window, and the button says what it does.
 */
const props = defineProps<{ open: boolean; bulletin?: Bulletin | undefined; busy: boolean; now: number }>();
defineEmits<{ publish: []; close: [] }>();
const { t, locale } = useI18n();

const list = (words: readonly string[]): string => new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(words);
const widgets = computed(() => props.bulletin?.widgets ?? []);
const pages = computed(() => props.bulletin?.statusPages ?? []);
const seeing = computed(() => widgets.value.filter((widget) => widget.componentIds.length > 0));
const telling = computed(() => pages.value.filter((page) => page.shown));

function widgetRow(widget: Bulletin['widgets'][number]) {
  const sees = widget.componentIds.length > 0;
  const names = widget.componentIds.flatMap((id) => props.bulletin?.components.find((component) => component.id === id)?.name ?? []);
  const note = sees ? t('shirase.bulletins.publish.shows', { components: list(names) }) : t('shirase.bulletins.publish.showsNone');
  return { key: `${widget.kind}:${widget.id}`, part: 'publish-widget', icon: 'eye', name: t('shirase.components.widget', { name: widget.name }), note, sees, place: sees ? 0 : 2 } as const;
}
function pageRow({ groupId, name, componentIds, shown }: Bulletin['statusPages'][number]) {
  const names = componentIds.length > 0;
  const note = shown ? 'anyone' : names ? 'everyCompany' : 'showsNone';
  return { key: `page:${groupId}`, part: 'publish-page', icon: 'globe', name: statusPageName(name, t), note: t(`shirase.bulletins.publish.${note}`), sees: shown, place: shown ? 0 : names ? 1 : 2 } as const;
}
/** First where it will be seen, and last where none of its components are. */
const rows = computed(() => [...widgets.value.map(widgetRow), ...pages.value.map(pageRow)].sort((a, b) => a.place - b.place));
const companies = computed(() => {
  const chosen = props.bulletin?.companies ?? null;
  return chosen === null ? t('shirase.bulletins.publish.allCompanies') : companyNames(chosen, (count) => t('shirase.bulletins.companies.more', { count }, count), locale.value);
});
const when = computed(() => (props.bulletin?.schedule ? asSentence(windowWords(props.bulletin.schedule, { t, locale: locale.value, now: props.now })) : undefined));
/** A maintenance that waits for its day is not seen «as soon as you publish it». */
const warning = computed(() => {
  const from = props.bulletin && unseenUntil(props.bulletin, props.now);
  return from === undefined ? t('shirase.bulletins.publish.irreversible') : t('shirase.bulletins.publish.later', { day: formatWeekday(from, locale.value) });
});
const label = computed(() => {
  const [[widget, ...otherWidgets], [page, ...otherPages]] = [seeing.value, telling.value];
  const customers = widget && t(`shirase.bulletins.publish.place.${otherWidgets.length > 0 ? 'widgets' : 'widget'}`, { name: widget.name, count: otherWidgets.length + 1 });
  if (page === undefined) return customers === undefined ? t('shirase.bulletins.publish.none') : t('shirase.bulletins.publish.for', { customers });
  const own = otherWidgets.length === 0 && page.name === widget?.name;
  const where = otherPages.length > 0 ? 'pages' : own ? 'itsPage' : page.name === null ? 'generalPage' : 'page';
  return t('shirase.bulletins.publish.in', { places: list([...(customers === undefined ? [] : [customers]), t(`shirase.bulletins.publish.place.${where}`, { name: page.name, count: otherPages.length + 1 })]) });
});
</script>

<template>
  <UiDialog
    :open="open"
    :title="t(`shirase.bulletins.publish.title.${bulletin?.kind ?? 'INCIDENT'}`)"
    @close="$emit('close')"
  >
    <div
      v-if="open && bulletin"
      class="who"
      data-part="publish-dialog"
    >
      <p class="cfg-muted who__title">
        «{{ bulletin.title }}»
      </p>
      <ul
        v-if="rows.length > 0"
        class="who__list"
      >
        <li
          v-for="row in rows"
          :key="row.key"
          class="who__row"
          :data-part="row.part"
        >
          <UiIcon
            class="who__mark"
            :class="{ 'who__mark--sees': row.sees }"
            :name="row.sees ? row.icon : 'minus'"
          />
          <div class="who__words">
            <p :class="{ 'cfg-strong': row.sees }">
              {{ row.name }}
            </p>
            <p class="cfg-muted who__note">
              {{ row.note }}
            </p>
          </div>
          <span :class="row.sees ? 'cfg-strong' : 'cfg-muted'">{{ t(row.sees ? 'shirase.bulletins.publish.sees' : 'shirase.bulletins.publish.notSees') }}</span>
        </li>
      </ul>
      <UiNotice
        v-if="seeing.length + telling.length === 0"
        tone="warning"
        data-part="publish-nobody"
      >
        {{ t('shirase.bulletins.publish.nobody') }}
      </UiNotice>
      <p
        v-if="when"
        class="who__fact"
        data-part="publish-when"
      >
        <UiIcon name="calendar" />{{ when }}
      </p>
      <p
        v-if="seeing.length > 0"
        class="who__fact"
        data-part="publish-companies"
      >
        <UiIcon name="people" /><span>{{ t('shirase.bulletins.publish.companies') }} <strong>{{ companies }}</strong></span>
      </p>
      <p class="who__fact who__irreversible">
        <UiIcon name="info" />{{ warning }}
      </p>
    </div>
    <template #footer>
      <UiButton
        variant="quiet"
        data-part="keep-editing"
        @click="$emit('close')"
      >
        {{ t('shirase.bulletins.publish.keepEditing') }}
      </UiButton>
      <UiButton
        data-part="publish"
        :busy="busy"
        @click="$emit('publish')"
      >
        {{ label }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.who {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.who__title {
  overflow-wrap: anywhere;
}

.who__list {
  margin: 0;
  padding: 0;
  list-style: none;
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.who__row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-3);
}

.who__row + .who__row {
  border-top: 1px solid var(--color-line);
}

.who__mark {
  flex: none;
  color: var(--color-ink-muted);
}

.who__mark--sees {
  color: var(--color-success-line);
}

.who__words {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.who__note,
.who__irreversible {
  font-size: var(--text-sm);
}

.who__fact {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}

.who__irreversible {
  color: var(--color-ink-muted);
}
</style>
