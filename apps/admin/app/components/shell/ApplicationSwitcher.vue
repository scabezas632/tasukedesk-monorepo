<script setup lang="ts">
import { APPLICATION_HOME } from '../../utils/applications';
import type { ApplicationId } from '../../utils/applications';

/**
 * ADR-0170 §8: «Desk» and «Dojo», in the menu of both applications, for who has both: with one there is nothing to choose. They are links, each to where its application starts, so they
 * open in another tab like any other. It is not the product switcher, which chooses among the products of the company and stays as it is from one application to the other.
 */
defineProps<{ applications: readonly ApplicationId[]; current: ApplicationId }>();
const { t } = useI18n();
</script>

<template>
  <nav
    v-if="applications.length > 1"
    class="apps"
    data-part="applications"
    :aria-label="t('shell.applications.label')"
  >
    <ul class="apps__list">
      <li
        v-for="application in applications"
        :key="application"
      >
        <NuxtLink
          class="apps__link"
          :to="APPLICATION_HOME[application]"
          :data-part="`application-${application}`"
          :aria-current="application === current ? 'true' : undefined"
        >
          {{ t(`shell.applications.${application}`) }}
        </NuxtLink>
      </li>
    </ul>
  </nav>
</template>

<style scoped>
/* Two halves in one frame, the frame of the product switcher below it. The open one has the ground of the rail's current item, without its coral edge: that one is the page's. */
.apps__list {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  gap: var(--space-1);
  margin: 0;
  padding: var(--space-1);
  list-style: none;
  border: 1px solid var(--color-rail-edge);
  border-radius: var(--radius-md);
}

.apps__link {
  display: grid;
  place-items: center;
  min-height: var(--tap);
  padding-inline: var(--space-2);
  color: var(--color-rail-ink);
  text-decoration: none;
  border-radius: var(--radius-sm);
}

.apps__link:hover {
  background: var(--color-rail-hover);
}

.apps__link[aria-current='true'] {
  font-weight: 700;
  background: var(--color-rail-current);
}
</style>
