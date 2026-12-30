<script setup lang="ts">
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import type { ChangelogRelease } from '../../utils/changelog';
import ChangelogChanges from './ChangelogChanges.vue';

/**
 * The announcement of a release marked `announce` («Novedades de la versión …»): its changes, by application as in the page, once for each agent. It only shows: the parent decides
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
    <ChangelogChanges
      v-if="release !== null"
      :changes="release.changes"
      :locale="locale"
    />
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
