<script setup lang="ts">
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import { textIn } from '../../utils/changelog';
import type { ChangelogRelease } from '../../utils/changelog';

/**
 * The announcement of a release marked `announce` («Novedades de la versión …»): its changes, in the language of the panel, once for each agent. It only shows: the parent decides
 * which release (`useChangelogNotice`) and keeps it as seen when the agent closes it («Entendido», the cross, Escape) or goes on to every change («Ver todos los cambios»).
 */
defineProps<{ release: ChangelogRelease | null; locale: string }>();
const emit = defineEmits<{ close: []; 'open-changelog': [] }>();
const { t } = useI18n();
</script>

<template>
  <UiDialog
    :open="release !== null"
    :title="release === null ? '' : t('changelog.announcement.title', { version: release.version })"
    data-part="announcement"
    @close="emit('close')"
  >
    <ul
      v-if="release !== null"
      class="announcement__changes"
    >
      <li
        v-for="change in release.changes"
        :key="change.title.es"
        class="announcement__change"
      >
        <p
          class="announcement__title"
          data-part="change-title"
        >
          {{ textIn(change.title, locale) }}
        </p>
        <p
          class="announcement__text"
          data-part="change-text"
        >
          {{ textIn(change.text, locale) }}
        </p>
      </li>
    </ul>
    <template #footer>
      <UiButton
        variant="secondary"
        data-part="announcement-all"
        @click="emit('open-changelog')"
      >
        {{ t('changelog.announcement.all') }}
      </UiButton>
      <UiButton
        data-part="announcement-close"
        @click="emit('close')"
      >
        {{ t('changelog.announcement.close') }}
      </UiButton>
    </template>
  </UiDialog>
</template>

<style scoped>
.announcement__changes {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.announcement__change {
  display: grid;
  gap: var(--space-1);
}

.announcement__title {
  margin: 0;
  font-weight: 600;
}

.announcement__text {
  margin: 0;
  color: var(--color-ink-muted);
  line-height: var(--leading-body);
}
</style>
