<script setup lang="ts">
import { computed } from 'vue';
import type { BulletinSummary } from '@tasuke/sdk';
import ConfigPage from '../../../components/config/ConfigPage.vue';
import ConfigPageAction from '../../../components/config/ConfigPageAction.vue';
import BulletinBoardPanel from '../../../components/shirase/BulletinBoardPanel.vue';
import UiIcon from '../../../components/ui/UiIcon.vue';
import UiNotice from '../../../components/ui/UiNotice.vue';
import { sendBulletin, useBulletinBoard, useBulletinCatalog, useKeptPage } from '../../../composables/useBulletins';
import type { BulletinAction, BulletinOutcome } from '../../../composables/useBulletins';
import { useNow } from '../../../composables/useNow';
import { usePolling } from '../../../composables/usePolling';
import { bulletinPath, mayDraft, mayPublish } from '../../../utils/bulletins';

/** ADR-0173 §2: Shirase › «Comunicados», its home. It refreshes itself like the other queues, keeping what is on screen, and saying so, when a reading fails. */
const { t } = useI18n();
useHead({ title: () => t('shirase.bulletins.title') });
const { agent } = useWorkspace();
const router = useRouter();
const api = useApi();
const board = useBulletinBoard();
const catalog = useBulletinCatalog();
const now = useNow();
const { state, code, stale, retry } = useKeptPage(board, catalog);
usePolling(() => void Promise.all([board.refresh(), catalog.refresh()]), 30_000);
async function change(action: BulletinAction): Promise<BulletinOutcome> {
  const outcome = await sendBulletin(api, action, t);
  await board.refresh();
  return outcome;
}
const discard = ({ id, version }: BulletinSummary): Promise<BulletinOutcome> => change({ kind: 'discard', id, body: { expectedVersion: version } });
const join = (into: string, drafts: readonly BulletinSummary[]): Promise<BulletinOutcome> =>
  change({ kind: 'join', id: into, body: { drafts: drafts.map(({ id, version }) => ({ id, expectedVersion: version })) } });
const hasComponents = computed(() => catalog.data.value !== undefined && (catalog.data.value.components.length > 0 || catalog.data.value.groups.some((group) => group.components.length > 0)));
</script>

<template>
  <ConfigPage
    :title="t('shirase.bulletins.title')"
    :description="t('shirase.bulletins.description')"
    product-name=""
    :state="state"
    :code="code"
    @retry="retry"
  >
    <ConfigPageAction v-if="mayDraft(agent) && hasComponents">
      <NuxtLink
        class="new"
        to="/shirase/bulletins/new"
        data-part="new-bulletin"
      >
        <UiIcon name="plus" />
        <span class="new__wide">{{ t('shirase.bulletins.new') }}</span>
        <span
          class="new__phone"
          aria-hidden="true"
        >{{ t('shirase.bulletins.newShort') }}</span>
      </NuxtLink>
    </ConfigPageAction>
    <UiNotice
      v-if="stale"
      tone="warning"
      data-part="stale"
    >
      {{ t('inbox.stale') }}
    </UiNotice>
    <BulletinBoardPanel
      v-if="board.data.value && catalog.data.value"
      :board="board.data.value"
      :catalog="catalog.data.value"
      :publishes="mayPublish(agent)"
      :drafts="mayDraft(agent)"
      :administers="agent?.platformAdmin === true"
      :now="now"
      :discard="discard"
      :join="join"
      @added="(id) => router.push(bulletinPath(id))"
    />
  </ConfigPage>
</template>

<style scoped>
.new {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap);
  padding: var(--space-2) var(--space-4);
  font-weight: 600;
  text-decoration: none;
  color: var(--color-action-ink);
  background: var(--color-action);
  border-radius: var(--radius-md);
}

.new:hover {
  background: var(--color-action-hover);
}

.new__phone {
  display: none;
}

/* A phone says it in one word; the whole name stays for a screen reader. */
@media (max-width: 47.99rem) {
  .new__phone {
    display: inline;
  }

  .new__wide {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
}
</style>
