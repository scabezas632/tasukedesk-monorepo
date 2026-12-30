<script setup lang="ts">
import { APPLICATION_ICONS } from '../../utils/applications';
import { changesByArea, textIn } from '../../utils/changelog';
import type { ChangelogChange } from '../../utils/changelog';
import UiIcon from '../ui/UiIcon.vue';

/**
 * The changes of one release, grouped by the application of the panel they belong to, with the name and the icon it has in the switcher, and «General» for what is of the whole
 * panel or of more than one. Each change is a short title and a sentence in the language of the panel. «Cambios recientes» and the announcement of a release draw it under an `h2`.
 */
defineProps<{ changes: readonly ChangelogChange[]; locale: string }>();
const { t } = useI18n();
</script>

<template>
  <div class="changes">
    <section
      v-for="group in changesByArea(changes)"
      :key="group.area"
      class="changes__area"
      data-part="area"
      :data-area="group.area"
    >
      <h3 class="changes__name">
        <UiIcon
          :name="group.area === 'general' ? 'grid' : APPLICATION_ICONS[group.area]"
          :size="18"
        />
        {{ group.area === 'general' ? t('changelog.general') : t(`shell.applications.${group.area}`) }}
      </h3>
      <ul class="changes__list">
        <li
          v-for="change in group.changes"
          :key="change.title.es"
          class="changes__change"
          data-part="change"
        >
          <p
            class="changes__title"
            data-part="change-title"
          >
            {{ textIn(change.title, locale) }}
          </p>
          <p
            class="changes__text"
            data-part="change-text"
          >
            {{ textIn(change.text, locale) }}
          </p>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.changes {
  display: grid;
  gap: var(--space-5);
}

.changes__area {
  display: grid;
  gap: var(--space-2);
}

.changes__name {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  font-family: var(--font-title);
  font-size: var(--text-md);
  line-height: var(--leading-tight);
}

/* The changes hang under the name of their application, past its icon, so the names are what the eye finds first. */
.changes__list {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  padding-inline-start: calc(18px + var(--space-2));
  list-style: none;
}

.changes__change {
  display: grid;
  gap: var(--space-1);
}

.changes__title {
  margin: 0;
  font-weight: 600;
}

.changes__text {
  margin: 0;
  color: var(--color-ink-muted);
  line-height: var(--leading-body);
}
</style>
