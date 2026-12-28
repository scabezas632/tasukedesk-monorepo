<script setup lang="ts">
import { computed } from 'vue';
import type { IconName } from '../../ui/icons';
import { allComponentsWords, previewPath, shownAddress } from '../../../utils/status-pages';
import type { StatusPageRow } from '../../../utils/status-pages';
import ConfigDialog from '../../config/ConfigDialog.vue';
import UiButton from '../../ui/UiButton.vue';
import UiIcon from '../../ui/UiIcon.vue';
import UiNotice from '../../ui/UiNotice.vue';

/** ADR-0173 §8: before a page is on, what anybody with its link will see, and what not. Open while there is a `row`. `generalOn`: whoever has the link of the general page will see it there too. */
const props = withDefaults(defineProps<{ row?: StatusPageRow; generalOn?: boolean; busy?: boolean; error?: string }>(), { row: undefined, generalOn: false, busy: false, error: undefined });
const emit = defineEmits<{ submit: []; change: []; close: [] }>();
const { t, locale } = useI18n();
const copy = (key: string, named: Record<string, unknown> = {}): string => t(`shirase.statusPage.turnOn.${key}`, named);
const general = computed(() => props.row?.name === null);
const title = computed(() => (general.value ? copy('generalTitle') : copy('title', { name: props.row?.name ?? '' })));

/** «1 comunicado abierto y 4 cerrados de los últimos 90 días», only those there are. */
const told = computed(() => {
  const { openCount = 0, closedCount = 0 } = props.row?.page ?? {};
  if (openCount + closedCount === 0) return undefined;
  const counted = (key: string, count: number): string => t(`shirase.statusPage.count.${key}`, { count }, count);
  const bulletins =
    openCount > 0 && closedCount > 0
      ? t('shirase.statusPage.count.both', { open: counted('open', openCount), closed: counted('closedToo', closedCount) })
      : openCount > 0 ? counted('open', openCount) : counted('closed', closedCount);
  return { words: copy('told', { bulletins }), see: t('shirase.statusPage.turnOn.see', openCount + closedCount) };
});

const facts = computed((): ReadonlyArray<{ readonly id: string; readonly icon: IconName; readonly title: string; readonly text: string }> => [
  { id: 'public', icon: 'eye', title: copy('public'), text: copy('publicText', { components: allComponentsWords(props.row?.page.components ?? [], locale.value) }) },
  { id: 'who', icon: 'people', title: copy('who'), text: props.generalOn ? `${copy('whoText')} ${copy('whoGeneral')}` : copy('whoText') },
  { id: 'hidden', icon: 'minus', title: copy('hidden'), text: copy(general.value ? 'generalHiddenText' : 'hiddenText') },
]);
</script>

<template>
  <ConfigDialog
    :open="row !== undefined"
    :title="title"
    :submit-label="copy('submit')"
    :busy="busy"
    :error="error"
    @submit="emit('submit')"
    @close="emit('close')"
  >
    <template v-if="row">
      <p
        class="turn-on__where"
        data-part="where"
      >
        <span>{{ copy('where') }} <strong>{{ shownAddress(row.page.url) }}</strong></span>
        <UiButton
          variant="link"
          data-part="change"
          @click="emit('change')"
        >
          {{ t('shirase.statusPage.change') }}
        </UiButton>
      </p>
      <ul class="turn-on__facts">
        <li
          v-for="fact in facts"
          :key="fact.id"
          :data-part="fact.id"
        >
          <span class="turn-on__mark"><UiIcon :name="fact.icon" /></span>
          <div>
            <p class="cfg-strong">
              {{ fact.title }}
            </p>
            <p class="turn-on__text">
              {{ fact.text }}<template v-if="fact.id === 'public' && told">
                {{ ` ${told.words} ` }}<a
                  :href="previewPath(row.key)"
                  target="_blank"
                  rel="noopener"
                  data-part="see"
                >{{ told.see }}</a>.
              </template>
            </p>
          </div>
        </li>
      </ul>
      <UiNotice
        tone="warning"
        silent
      >
        {{ copy('sameInstallation') }}
      </UiNotice>
    </template>
    <template #beside>
      <UiButton
        v-if="row"
        variant="secondary"
        :href="previewPath(row.key)"
        target="_blank"
        rel="noopener"
        data-part="preview"
      >
        {{ copy('preview') }}
      </UiButton>
    </template>
  </ConfigDialog>
</template>

<style scoped>
.turn-on__where {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-3);
  overflow-wrap: anywhere;
}

.turn-on__facts {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.turn-on__facts li {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: var(--space-3);
}

.turn-on__mark {
  display: grid;
  place-items: center;
  inline-size: 2.5rem;
  block-size: 2.5rem;
  background: var(--color-surface-sunken);
  border-radius: var(--radius-md);
}

.turn-on__text {
  overflow-wrap: anywhere;
}
</style>
