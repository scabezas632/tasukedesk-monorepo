<script setup lang="ts">
import { computed, ref } from 'vue';
import BulletinEditor from '../../../components/shirase/BulletinEditor.vue';
import ConfigDialog from '../../../components/config/ConfigDialog.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import UiState from '../../../components/ui/UiState.vue';
import { useBulletin, useBulletinCatalog } from '../../../composables/useBulletins';
import { useNow } from '../../../composables/useNow';
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';
import { mayDraft, mayPublish } from '../../../utils/bulletins';
import { problemCode } from '../../../utils/problem';

/** ADR-0173 §2: a new incident or maintenance. Its draft gets its own address once it is saved. */
const { t } = useI18n();
useHead({ title: () => t('shirase.bulletins.new') });
const { agent } = useWorkspace();
const router = useRouter();
const catalog = useBulletinCatalog();
const bulletin = useBulletin(() => undefined);
const now = useNow();

const dirty = ref(false);
const unsaved = useUnsavedChanges(dirty, () => true);
const go = (path: string): void => {
  dirty.value = false;
  void router.replace(path);
};
const failure = computed<unknown>(() => (catalog.data.value === undefined ? catalog.error.value : undefined));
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
          @click="catalog.refresh()"
        >
          {{ t('common.retry') }}
        </UiButton>
      </template>
    </UiState>
    <UiState
      v-else-if="!agent || !catalog.data.value"
      kind="loading"
      :title="t('config.loading')"
    />
    <UiState
      v-else-if="!mayDraft(agent)"
      kind="error"
      code="BULLETIN_NOT_ALLOWED"
    />
    <BulletinEditor
      v-else
      :bulletin="bulletin.data.value"
      :catalog="catalog.data.value"
      :publishes="mayPublish(agent)"
      :agent-name="agent.displayName"
      :submit="bulletin.submit"
      :now="now"
      @dirty="(value) => (dirty = value)"
      @saved="(id) => go(`/shirase/bulletins/${id}`)"
      @published="(id) => go(`/shirase/bulletins/${id}`)"
      @show="() => bulletin.data.value && go(`/shirase/bulletins/${bulletin.data.value.id}`)"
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
