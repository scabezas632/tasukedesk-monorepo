<script setup lang="ts">
import { cardGallery } from '../../../utils/report-draft';
import type { CardContent, DashboardScope } from '../../../utils/report-draft';
import UiButton from '../../ui/UiButton.vue';
import UiDialog from '../../ui/UiDialog.vue';
import UiIcon from '../../ui/UiIcon.vue';

/** What a new card may be (ADR-0192 §1): one that is ready, drawn as it will look, or one to write from nothing. */
defineProps<{ open: boolean; scope: DashboardScope }>();
const emit = defineEmits<{ choose: [title: string, content: CardContent]; own: []; close: [] }>();
const { t } = useI18n();
const say = (key: string): string => t(`analytics.dashboards.editor.${key}`);
const looksOf = ({ shape, groupings }: CardContent): 'figure' | 'columns' | 'rows' => (shape === 'FIGURE' ? 'figure' : groupings[0]?.by === 'TIME' ? 'columns' : 'rows');
</script>

<template>
  <UiDialog
    class="gallery"
    :open="open"
    :title="say('add')"
    sheet
    @close="emit('close')"
  >
    <div
      v-if="open"
      class="gallery__body"
    >
      <p class="gallery__text">
        {{ say('gallery.text') }}
      </p>
      <section
        v-for="{ group, kinds } in cardGallery(scope)"
        :key="group"
      >
        <h3>{{ say(`gallery.groups.${group}`) }}</h3>
        <ul>
          <li
            v-for="{ kind, content } in kinds"
            :key="kind"
          >
            <button
              type="button"
              class="gallery__kind"
              :data-kind="kind"
              @click="emit('choose', say(`gallery.kinds.${kind}`), content)"
            >
              <span
                class="gallery__drawing"
                :class="`gallery__drawing--${looksOf(content)}`"
                aria-hidden="true"
              ><i /><i /><i /><i /></span>
              {{ say(`gallery.kinds.${kind}`) }}
            </button>
          </li>
        </ul>
      </section>
      <button
        type="button"
        class="gallery__kind gallery__kind--own"
        data-part="gallery-own"
        @click="emit('own')"
      >
        <UiIcon name="plus" />
        <span><strong>{{ say('gallery.own') }}</strong>{{ say('gallery.ownText') }}</span>
      </button>
    </div>
    <template #footer>
      <UiButton
        variant="quiet"
        data-part="cancel"
        @click="emit('close')"
      >
        {{ t('common.cancel') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.gallery__body {
  display: grid;
  gap: var(--space-4);
  padding-block: var(--space-4);
}

.gallery__text,
.gallery h3 {
  margin: 0;
}

.gallery__text {
  color: var(--color-ink-muted);
}

.gallery h3 {
  margin-block-end: var(--space-2);
  font-size: var(--text-sm);
}

.gallery ul {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(10.5rem, 100%), 1fr));
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.gallery__kind {
  display: grid;
  align-content: start;
  gap: var(--space-2);
  inline-size: 100%;
  block-size: 100%;
  min-block-size: var(--tap);
  padding: var(--space-3);
  font: inherit;
  font-size: var(--text-sm);
  font-weight: 600;
  line-height: var(--leading-tight);
  color: var(--color-ink);
  text-align: start;
  background: var(--color-surface);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.gallery__kind:hover {
  border-color: var(--color-action-text);
}

.gallery__kind--own {
  grid-template-columns: auto minmax(0, 1fr);
  align-items: center;
  gap: var(--space-3);
  font-weight: 400;
  color: var(--color-ink-muted);
  border-style: dashed;
}

.gallery__kind--own strong {
  display: block;
  color: var(--color-ink);
}

/* Four bars, or a figure: what the card draws, not its data. */
.gallery__drawing {
  display: flex;
  gap: 0.375rem;
  block-size: 2.5rem;
}

.gallery__drawing i {
  background: var(--color-data-1);
}

.gallery__drawing--columns {
  align-items: flex-end;
  border-block-end: 1px solid var(--color-line-strong);
}

.gallery__drawing--columns i {
  flex: 0 1 1.25rem;
  block-size: 45%;
  border-radius: 3px 3px 0 0;
}

.gallery__drawing--columns i:nth-child(2) {
  block-size: 90%;
}

.gallery__drawing--columns i:nth-child(3) {
  block-size: 70%;
}

.gallery__drawing--rows {
  flex-direction: column;
  justify-content: center;
}

.gallery__drawing--rows i {
  inline-size: 85%;
  block-size: 0.375rem;
  border-radius: 0 3px 3px 0;
}

.gallery__drawing--rows i:nth-child(2) {
  inline-size: 60%;
}

.gallery__drawing--rows i:nth-child(3) {
  inline-size: 40%;
}

.gallery__drawing--rows i:nth-child(4) {
  inline-size: 20%;
}

.gallery__drawing--figure {
  flex-direction: column;
  justify-content: center;
}

.gallery__drawing--figure i {
  display: none;
  border-radius: 3px;
}

.gallery__drawing--figure i:nth-child(1) {
  display: block;
  inline-size: 3.5rem;
  block-size: 1.25rem;
}

.gallery__drawing--figure i:nth-child(2) {
  display: block;
  inline-size: 5rem;
  block-size: 0.375rem;
  background: var(--color-line-strong);
}

@media (min-width: 48rem) {
  .gallery {
    width: min(46rem, calc(100vw - 2rem));
  }
}
</style>
