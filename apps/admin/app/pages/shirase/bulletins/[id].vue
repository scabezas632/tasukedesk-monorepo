<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import BulletinEditor from '../../../components/shirase/BulletinEditor.vue';
import BulletinView from '../../../components/shirase/BulletinView.vue';
import ConfigDialog from '../../../components/config/ConfigDialog.vue';
import UiButton from '../../../components/ui/UiButton.vue';
import UiNotice from '../../../components/ui/UiNotice.vue';
import UiState from '../../../components/ui/UiState.vue';
import { useBulletin, useBulletinCatalog, useKeptPage } from '../../../composables/useBulletins';
import { useNow } from '../../../composables/useNow';
import { usePolling } from '../../../composables/usePolling';
import type { RememberServices } from '../../../composables/useServiceChoices';
import { useUnsavedChanges } from '../../../composables/useUnsavedChanges';
import { bulletinTitle } from '../../../utils/bulletin-alerts';
import { bulletinPath, mayDraft, mayPublish } from '../../../utils/bulletins';
import { pushToast } from '../../../utils/toasts';

/** ADR-0173 §2: one bulletin: a draft opens the editor for who may write it; a published one, and a discarded one, its page. */
const { t, locale } = useI18n();
const route = useRoute();
const router = useRouter();
const id = String(route.params.id);
const { agent } = useWorkspace();
const catalog = useBulletinCatalog();
const bulletin = useBulletin(() => id);
const now = useNow();
useHead({ title: () => (bulletin.data.value ? bulletinTitle(bulletin.data.value, t) : t('shirase.bulletins.title')) });

/** Decided once, when it is first read: a draft somebody else publishes must not take the editor, and what was typed, from under the agent. */
const editing = ref<boolean>();
watch(
  [bulletin.data, agent],
  ([read, who]) => {
    if (editing.value === undefined && read !== undefined && who !== undefined) editing.value = read.publishedAt === null && read.discarded === null && mayDraft(who);
  },
  { immediate: true },
);
/** It stays fresh like the queues, also while it is written: the editor says what changed, and never takes what was typed. */
usePolling(() => void bulletin.refresh(), 30_000);

const api = useApi();
/** Read again at the end, the draft says what the table knows now. */
const remember: RememberServices = async (services) => {
  const [kept, lost]: [string[], string[]] = [[], []];
  for (const { name, componentIds } of services) {
    try {
      await api('/api/monitoring/services', { method: 'POST', body: { names: [name], componentIds } });
      kept.push(name);
    } catch {
      lost.push(name);
    }
  }
  if (lost.length > 0) pushToast({ kind: 'error', message: t('shirase.bulletins.toast.notRemembered', { names: new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(lost) }, lost.length) });
  await bulletin.refresh();
  return kept;
};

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
/** ADR-0173 §6: one that was joined with another goes on to the one that stays, whatever led here. Who was writing it goes when they ask, and loses nothing before. */
const into = computed(() => (editing.value === false ? bulletin.data.value?.discarded?.into : undefined) ?? undefined);
watch(
  into,
  (stays) => {
    if (stays !== undefined) void router.replace(bulletinPath(stays));
  },
  { immediate: true },
);
const { state, code, stale, retry } = useKeptPage(bulletin, catalog);
</script>

<template>
  <div class="page">
    <UiNotice
      v-if="stale"
      class="page__stale"
      tone="warning"
      data-part="stale"
    >
      {{ t('inbox.stale') }}
    </UiNotice>
    <UiState
      v-if="state === 'error'"
      kind="error"
      :code="code"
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
      v-else-if="state === 'loading' || editing === undefined || into !== undefined"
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
      :remember="remember"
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

.page__stale {
  margin-block-end: var(--space-4);
}

@media (max-width: 47.99rem) {
  .page {
    padding: var(--space-4) var(--space-3) var(--space-6);
  }
}
</style>
