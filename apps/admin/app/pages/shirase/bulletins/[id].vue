<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import BulletinEditor from '../../../components/shirase/BulletinEditor.vue';
import BulletinView from '../../../components/shirase/BulletinView.vue';
import ConfigDialog from '../../../components/config/ConfigDialog.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import UiState from '../../../components/ui/UiState.vue';
import { useBulletin, useBulletinCatalog } from '../../../composables/useBulletins';
import { useNow } from '../../../composables/useNow';
import { usePolling } from '../../../composables/usePolling';
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';
import { mayDraft, mayPublish } from '../../../utils/bulletins';
import { problemCode } from '../../../utils/problem';

/** ADR-0173 §2: one bulletin: a draft opens the editor for who may write it; a published one, its page. */
const { t } = useI18n();
const route = useRoute();
const router = useRouter();
const id = String(route.params.id);
const { agent } = useWorkspace();
const catalog = useBulletinCatalog();
const bulletin = useBulletin(() => id);
const now = useNow();
useHead({ title: () => bulletin.data.value?.title ?? t('shirase.bulletins.title') });

/** Decided once, when it is first read: a draft somebody else publishes must not take the editor, and what was typed, from under the agent. */
const editing = ref<boolean>();
watch(
  [bulletin.data, agent],
  ([read, who]) => {
    if (editing.value === undefined && read !== undefined && who !== undefined) editing.value = read.publishedAt === null && mayDraft(who);
  },
  { immediate: true },
);
/** A published page stays fresh like the queues; what is being typed is the screen's own. */
usePolling(() => {
  if (editing.value === false) void bulletin.refresh();
}, 30_000);

const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, () => true);
const toList = (): void => {
  dirty.value = false;
  void router.push('/shirase/bulletins');
};
const published = (): void => {
  dirty.value = false;
  editing.value = false;
};
const ready = computed(() => bulletin.data.value !== undefined && catalog.data.value !== undefined && editing.value !== undefined);
const failure = computed<unknown>(() => (ready.value ? undefined : (bulletin.error.value ?? catalog.error.value)));
const retry = (): Promise<unknown> => Promise.all([bulletin.refresh(), catalog.refresh()]);
</script>

<template>
  <div class="page">
    <UiState
      v-if="failure"
      kind="error"
      :code="problemCode(failure)"
    >
      <template #actions>
        <UiButton
          variant="secondary"
          @click="retry"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <UiState
      v-else-if="!ready"
      kind="loading"
      :title="t('config.loading')"
    />
    <BulletinEditor
      v-else-if="editing"
      :bulletin="bulletin.data.value"
      :catalog="catalog.data.value!"
      :publishes="mayPublish(agent)"
      :agent-name="agent?.displayName ?? ''"
      :submit="bulletin.submit"
      :now="now"
      @dirty="(value) => (dirty = value)"
      @published="published"
      @show="published"
      @discarded="toList"
    />
    <BulletinView
      v-else
      :bulletin="bulletin.data.value!"
      :catalog="catalog.data.value!"
      :publishes="mayPublish(agent)"
      :submit="bulletin.submit"
      :now="now"
      :focus-composer="route.query.publish === '1'"
      @dirty="(value) => (dirty = value)"
      @linked="bulletin.refresh()"
    />
    <ConfigDialog
      :open="unsaved.asking.value"
      :title="t('config.unsavedChanges.title')"
      :submit-label="t('config.unsavedChanges.leave')"
      @submit="unsaved.leave()"
      @close="unsaved.stay()"
    >
      <p>{{ t('config.unsavedChanges.text') }}</p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.page {
  padding: var(--space-5) var(--space-5) var(--space-6);
}

@media (max-width: 47.99rem) {
  .page {
    padding: var(--space-4) var(--space-3) var(--space-6);
  }
}
</style>
