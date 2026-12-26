<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import type { Bulletin, ServiceCatalog } from '@tasuke/sdk';
import type { SubmitBulletin } from '../../composables/useBulletins';
import { momentWords, timeToday, worstImpact } from '../../utils/bulletins';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import BulletinHead from './BulletinHead.vue';
import ChangeDialog from './ChangeDialog.vue';
import ImpactTag from './ImpactTag.vue';
import StageTag from './StageTag.vue';
import UpdateComposer from './UpdateComposer.vue';
import UpdateList from './UpdateList.vue';

/**
 * ADR-0173 §2, §9: a published incident, and a draft for who may not write it. Who publishes adds updates, corrects texts and changes its title and components; a resolved one
 * takes no more updates and keeps its components, though its title can still be corrected: customers read it a day more. Everyone else reads the same page without the actions.
 */
const props = defineProps<{ bulletin: Bulletin; catalog: ServiceCatalog; publishes: boolean; submit: SubmitBulletin; now: number; focusComposer?: boolean }>();
const emit = defineEmits<{ dirty: [dirty: boolean] }>();
const { t, locale } = useI18n();

const published = computed(() => props.bulletin.publishedAt !== null);
const open = computed(() => published.value && props.bulletin.closedAt === null);
const overline = computed(() => {
  const { startedAt } = props.bulletin;
  if (startedAt === null) return t('shirase.bulletins.detail.incident');
  const time = timeToday(startedAt, props.now, locale.value);
  return time === undefined
    ? t('shirase.bulletins.detail.incidentDate', { date: momentWords(startedAt, props.now, locale.value) })
    : t('shirase.bulletins.detail.incidentTime', { time });
});
const impact = computed(() => worstImpact(props.bulletin.components));
const seeing = computed(() => props.bulletin.widgets.filter((widget) => widget.componentIds.length > 0));
const changing = ref(false);

const composing = ref(false);
const correcting = ref(false);
watch([composing, correcting, open], () => emit('dirty', (open.value && composing.value) || correcting.value), { immediate: true });
</script>

<template>
  <div class="detail">
    <BulletinHead
      :overline="overline"
      :title="bulletin.title"
    >
      <StageTag :stage="bulletin.stage" />
      <ImpactTag
        v-if="impact"
        :state="impact"
      />
    </BulletinHead>
    <UiNotice
      v-if="!published"
      tone="info"
    >
      {{ t('shirase.bulletins.detail.draftNote') }}
    </UiNotice>
    <div class="detail__columns">
      <div class="detail__main">
        <UpdateComposer
          v-if="publishes && open"
          :bulletin="bulletin"
          :submit="submit"
          :focus="focusComposer"
          @dirty="(value) => (composing = value)"
        />
        <UiNotice
          v-if="published && !open"
          tone="info"
          silent
        >
          {{ t('shirase.bulletins.detail.resolved') }}
        </UiNotice>
        <UpdateList
          v-if="published"
          :bulletin="bulletin"
          :publishes="publishes"
          :submit="submit"
          :now="now"
          @dirty="(value) => (correcting = value)"
        />
        <p
          v-else-if="bulletin.draftText"
          class="cfg-card detail__draft"
        >
          {{ bulletin.draftText }}
        </p>
      </div>
      <aside class="detail__side">
        <section
          class="cfg-card side"
          data-part="side-components"
        >
          <h2>{{ t('shirase.bulletins.detail.components') }}</h2>
          <ul>
            <li
              v-for="component in bulletin.components"
              :key="component.id"
              class="side__row"
            >
              <span>{{ component.groupName === null ? component.name : `${component.groupName} · ${component.name}` }}</span>
              <ImpactTag
                v-if="component.impact"
                :state="component.impact"
              />
            </li>
          </ul>
          <p
            v-if="publishes && published"
            class="side__change"
          >
            <UiButton
              variant="quiet"
              data-part="change"
              @click="changing = true"
            >
              {{ t(open ? 'shirase.bulletins.detail.change' : 'shirase.bulletins.detail.changeResolvedTitle') }}
            </UiButton>
          </p>
        </section>
        <section
          class="cfg-card side"
          data-part="side-seen"
        >
          <h2>{{ t('shirase.bulletins.detail.seenIn') }}</h2>
          <ul v-if="seeing.length > 0">
            <li
              v-for="widget in seeing"
              :key="widget.id"
              class="side__seen"
            >
              <UiIcon
                name="eye"
                :size="16"
              />{{ t('shirase.components.widget', { name: widget.name }) }}
            </li>
          </ul>
          <p
            v-else
            class="cfg-muted"
          >
            {{ t('shirase.bulletins.detail.seenNowhere') }}
          </p>
        </section>
      </aside>
    </div>
    <ChangeDialog
      v-if="publishes"
      :open="changing"
      :bulletin="bulletin"
      :catalog="catalog"
      :submit="submit"
      @close="changing = false"
    />
  </div>
</template>

<style scoped>
.detail {
  display: grid;
  gap: var(--space-4);
}

.detail__columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 22.5rem);
  align-items: start;
  gap: var(--space-4);
}

.detail__main,
.detail__side {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
}

.detail__draft {
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.side {
  display: grid;
  gap: var(--space-2);
}

.side h2 {
  font-size: var(--text-sm);
}

.side ul {
  display: grid;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.side__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  overflow-wrap: anywhere;
}

/* The words of the button start where the rest of the card does. */
.side__change {
  margin-inline-start: calc(var(--space-4) * -1);
}

.side__seen {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

@media (max-width: 63.99rem) {
  .detail__columns {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
