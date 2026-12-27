<script setup lang="ts">
import { computed, onMounted, ref, useTemplateRef } from 'vue';
import type { Alerted } from '../../utils/bulletin-alerts';
import { bulletinTitle, stayingOf } from '../../utils/bulletin-alerts';
import { affectedLine, bulletinPath } from '../../utils/bulletins';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import AlertTag from './AlertTag.vue';
import ServiceName from './monitoring/ServiceName.vue';
import ShiraseLink from './ShiraseLink.vue';

/**
 * ADR-0173 §6: the drafts to review, to choose the ones that are one failure. One of them stays, with the components and the alerts of all: before asking, it says which ones go and
 * whose text stays. `adds`: whether there is another incident to add them to. `refusal`: why the last one asked was not done, in words.
 */
const props = defineProps<{ drafts: readonly Alerted[]; adds: boolean; busy: boolean; refusal: string | undefined }>();
const emit = defineEmits<{ join: [chosen: readonly Alerted[]]; add: [chosen: readonly Alerted[]]; close: [] }>();
const { t } = useI18n();

const ticked = ref<ReadonlySet<string>>(new Set());
/** Those still there: one that somebody discarded meanwhile is not chosen any more. */
const chosen = computed(() => props.drafts.filter(({ id }) => ticked.value.has(id)));
function tick(id: string, on: boolean): void {
  ticked.value = new Set([...ticked.value].filter((other) => other !== id).concat(on ? id : []));
}

const outcome = computed(() => {
  const stays = stayingOf(chosen.value);
  const going = chosen.value.length - 1;
  if (stays === undefined || going === 0) return t('shirase.bulletins.join.hint');
  const written = chosen.value.filter(({ untouched }) => !untouched).length;
  const said = [t('shirase.bulletins.join.outcome', { count: going }, going)];
  if (written > 0) said.push(t('shirase.bulletins.join.text', { title: bulletinTitle(stays, t) }));
  if (written > 1) said.push(t('shirase.bulletins.join.lost', going));
  return said.join(' ');
});

const list = useTemplateRef<HTMLElement>('list');
onMounted(() => list.value?.querySelector('input')?.focus());
</script>

<template>
  <section
    class="join"
    data-part="to-review"
  >
    <div class="join__head">
      <h2 tabindex="-1">
        {{ t('shirase.bulletins.review.title') }} <span class="cfg-muted join__count">{{ drafts.length }}</span>
      </h2>
      <div class="join__moves">
        <strong
          class="join__chosen"
          data-part="chosen"
        >{{ t('shirase.bulletins.join.chosen', { count: chosen.length }, chosen.length) }}</strong>
        <UiButton
          variant="secondary"
          data-part="join-one"
          :busy="busy"
          :disabled="chosen.length < 2"
          @click="emit('join', chosen)"
        >
          <UiIcon name="merge" />{{ t('shirase.bulletins.join.inOne') }}
        </UiButton>
        <UiButton
          v-if="adds"
          variant="secondary"
          data-part="join-add"
          :disabled="busy || chosen.length === 0"
          @click="emit('add', chosen)"
        >
          {{ t('shirase.bulletins.join.add') }}
        </UiButton>
        <UiButton
          variant="quiet"
          data-part="join-cancel"
          :disabled="busy"
          @click="emit('close')"
        >
          {{ t('common.cancel') }}
        </UiButton>
      </div>
    </div>
    <UiNotice
      v-if="refusal"
      tone="error"
      data-part="join-refusal"
    >
      {{ refusal }}
    </UiNotice>
    <ul
      ref="list"
      class="cfg-card join__list"
      :aria-label="t('shirase.bulletins.join.list')"
    >
      <li
        v-for="draft in drafts"
        :key="draft.id"
        class="join__row"
        data-part="join-row"
      >
        <label class="join__choice">
          <input
            type="checkbox"
            :checked="ticked.has(draft.id)"
            :disabled="busy"
            @change="tick(draft.id, ($event.target as HTMLInputElement).checked)"
          >
          <span class="join__words">
            <span class="join__line">
              <span class="cfg-strong">{{ bulletinTitle(draft, t) }}</span>
              <AlertTag :active="draft.alerts.active > 0">
                {{ t(`shirase.bulletins.alerts.${draft.alerts.active > 0 ? 'active' : 'recovered'}`) }}
              </AlertTag>
            </span>
            <span class="cfg-muted join__line join__about">
              {{ draft.components.length === 0 ? '' : `${affectedLine(draft.components)}. ` }}{{ t('shirase.bulletins.alerts.by') }}
              <ServiceName
                v-for="name in draft.alerts.services.names"
                :key="name"
                :name="name"
              />
              <span v-if="draft.alerts.services.more > 0">{{ t('shirase.monitoring.signals.more', { count: draft.alerts.services.more }) }}</span>
            </span>
          </span>
        </label>
        <ShiraseLink :to="bulletinPath(draft.id)">
          {{ t('shirase.bulletins.review.open') }}
        </ShiraseLink>
      </li>
    </ul>
    <UiNotice
      tone="fact"
      data-part="outcome"
    >
      {{ outcome }}
    </UiNotice>
  </section>
</template>

<style scoped>
.join {
  display: grid;
  gap: var(--space-4);
}

.join__head,
.join__moves,
.join__row,
.join__line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.join__head {
  justify-content: space-between;
}

.join__head h2 {
  font-size: var(--text-md);
}

.join__count {
  font-family: var(--font-ui);
  font-size: var(--text-sm);
  font-weight: 400;
}

.join__chosen {
  margin-inline-end: var(--space-1);
}

.join__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.join__row {
  gap: var(--space-2) var(--space-3);
  padding: var(--space-1) var(--space-4);
}

.join__row + .join__row {
  border-top: 1px solid var(--color-line);
}

/* The whole line chooses it, but for the way to it. */
.join__choice {
  display: flex;
  flex: 1 1 14rem;
  align-items: center;
  gap: var(--space-3);
  min-width: 0;
  min-height: var(--tap);
  padding-block: var(--space-2);
  cursor: pointer;
}

.join__choice input {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
}

.join__words {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  overflow-wrap: anywhere;
}

.join__about {
  font-size: var(--text-sm);
}

/* The name of a service may be longer than a phone. */
.join__line > * {
  min-width: 0;
}
</style>
