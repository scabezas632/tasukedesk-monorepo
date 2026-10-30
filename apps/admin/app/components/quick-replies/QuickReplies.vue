<script setup lang="ts">
import { computed, ref, useId } from 'vue';
import type { CannedResponse, CannedResponseScope, ProductAgent, Topic } from '@tasuke/sdk';
import type { QuickReplyActions } from '../../composables/useQuickReplies';
import { problemMessageKey } from '../../utils/problem';
import { canAddQuickReply, canDeleteQuickReply, QUICK_REPLY_LIMITS, shownQuickReplies } from '../../utils/quick-replies';
import { topicPath } from '../../utils/topic-tree';
import ConfigDialog from '../config/ConfigDialog.vue';
import ConfigPageAction from '../config/ConfigPageAction.vue';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiState from '../ui/UiState.vue';
import { wordsOfMarkdown } from '../../utils/rich-text';
import UiDialog from '../ui/UiDialog.vue';
import QuickReplyEditor from './QuickReplyEditor.vue';
import QuickReplyHistory from './QuickReplyHistory.vue';

/**
 * The quick replies of one owner on its configuration page (ADR-0080 §6, §8, §9): the product's, a team's or the agent's own. Found by title, shortcut or text; the archived
 * ones on request. Each says its shortcut, whether it is for notes only and how many files it has; it is edited in place of the list, archived and restored, and deleted
 * after a question: a personal one directly, a product or team one only once archived. The limit of the owner counts the archived ones, as the API does.
 */
const props = defineProps<{
  replies: readonly CannedResponse[];
  scope: CannedResponseScope;
  forcedInternal: boolean;
  topics: readonly Topic[];
  productName: string;
  agentName: string;
  /** ADR-0080 §10: whether each reply offers its history (product and team replies). */
  history: boolean;
  agents: readonly ProductAgent[];
  actions: QuickReplyActions;
}>();
const { t, te } = useI18n();
const id = useId();

const query = ref('');
const archived = ref(false);
const shown = computed(() => shownQuickReplies(props.replies, { query: query.value, archived: archived.value }));
const max = computed(() => QUICK_REPLY_LIMITS[props.scope]);
const addable = computed(() => canAddQuickReply(props.replies, props.scope));

/** The reply being created (`new`) or edited: its form replaces the list until it is closed. The reply is read from the list, so a file added shows at once. */
const editing = ref<{ kind: 'new' } | { kind: 'edit'; id: string }>();
const edited = computed(() => (editing.value?.kind === 'edit' ? props.replies.find((candidate) => candidate.id === (editing.value as { id: string }).id) : undefined));
const close = (): void => void (editing.value = undefined);

const topicsOf = (reply: CannedResponse): string[] => reply.topicIds.map((topicId) => topicPath([...props.topics], topicId)?.join(t('common.pathSeparator'))).filter((path): path is string => path !== undefined);

/** A refusal of an action taken from the list (archive, restore), said next to it. */
const notice = ref<string>();
const busy = ref(false);
async function run(action: (replyId: string) => Promise<{ ok: boolean; code?: string }>, reply: CannedResponse): Promise<void> {
  if (busy.value) return;
  notice.value = undefined;
  busy.value = true;
  try {
    const outcome = await action(reply.id);
    if (!outcome.ok) notice.value = outcome.code ?? 'UNKNOWN';
  } finally {
    busy.value = false;
  }
}

/** The reply whose history is open (ADR-0080 §10): product and team replies only, a personal one is never audited. */
const historyOf = ref<CannedResponse>();
const offersHistory = (reply: CannedResponse): boolean => props.history && reply.scope !== 'PERSONAL';

const pendingDelete = ref<CannedResponse>();
const deleteError = ref<string>();
function askDelete(reply: CannedResponse): void {
  notice.value = undefined;
  deleteError.value = undefined;
  pendingDelete.value = reply;
}
async function confirmDelete(): Promise<void> {
  const reply = pendingDelete.value;
  if (reply === undefined || busy.value) return;
  busy.value = true;
  try {
    const outcome = await props.actions.remove(reply.id);
    if (outcome.ok) pendingDelete.value = undefined;
    else deleteError.value = outcome.code;
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <section
    class="qr"
    :aria-labelledby="`${id}-title`"
  >
    <ConfigPageAction v-if="editing === undefined">
      <UiButton
        data-part="quick-reply-add"
        :blocked="!addable"
        :blocked-reason="addable ? undefined : t('config.quickReplies.limitReached', { max })"
        @click="editing = { kind: 'new' }"
      >
        {{ t('config.quickReplies.add') }}
      </UiButton>
    </ConfigPageAction>

    <QuickReplyEditor
      v-if="editing !== undefined && (editing.kind === 'new' || edited !== undefined)"
      :key="editing.kind === 'new' ? 'new' : editing.id"
      :reply="edited"
      :forced-internal="forcedInternal"
      :topics="topics"
      :product-name="productName"
      :agent-name="agentName"
      :actions="actions"
      @created="(createdId) => (editing = { kind: 'edit', id: createdId })"
      @done="close"
      @cancel="close"
    />
    <template v-else>
      <h2
        :id="`${id}-title`"
        class="sr-only"
      >
        {{ t('config.quickReplies.listTitle') }}
      </h2>
      <div class="qr__bar">
        <UiInput
          v-model="query"
          class="qr__search"
          type="search"
          :label="t('config.quickReplies.search')"
          data-part="quick-replies-search"
        />
        <UiCheckbox
          v-model="archived"
          :label="t('config.quickReplies.showArchived')"
          data-part="quick-replies-archived"
        />
        <p
          class="qr__count"
          data-part="quick-replies-count"
        >
          {{ t('config.quickReplies.count', { count: replies.length, max }) }}
        </p>
      </div>
      <p
        v-if="notice"
        class="qr__error"
        role="alert"
        data-part="quick-replies-error"
      >
        {{ t(problemMessageKey(notice, (key) => te(key))) }}
      </p>

      <UiState
        v-if="replies.length === 0"
        kind="empty"
        :title="t('config.quickReplies.empty.title')"
        :description="t(`config.quickReplies.empty.${scope}`)"
      />
      <UiState
        v-else-if="shown.length === 0"
        kind="empty"
        compact
        :title="t('config.quickReplies.noMatch')"
      />
      <ul
        v-else
        class="qr__list"
        data-part="quick-reply-list"
      >
        <li
          v-for="reply in shown"
          :key="reply.id"
          class="qr__item"
          data-part="quick-reply"
          :data-reply-id="reply.id"
          :data-archived="reply.status === 'ARCHIVED' ? 'true' : undefined"
        >
          <div class="qr__head">
            <div class="qr__label">
              <h3 class="qr__name">
                {{ reply.title }}
              </h3>
              <code
                v-if="reply.shortcut"
                class="qr__shortcut"
              >/{{ reply.shortcut }}</code>
              <span
                v-if="reply.status === 'ARCHIVED'"
                class="cfg-tag"
              >{{ t('config.quickReplies.archivedTag') }}</span>
              <span
                v-if="reply.effectiveUsage === 'INTERNAL_ONLY'"
                class="cfg-tag"
              >{{ t('config.quickReplies.internalOnly') }}</span>
              <span
                v-if="reply.attachmentCount > 0"
                class="cfg-tag"
              >{{ t('config.quickReplies.fileCount', reply.attachmentCount) }}</span>
            </div>
            <div class="qr__actions">
              <template v-if="reply.status === 'ACTIVE'">
                <UiButton
                  variant="quiet"
                  :aria-label="t('config.quickReplies.editOf', { title: reply.title })"
                  @click="editing = { kind: 'edit', id: reply.id }"
                >
                  {{ t('config.quickReplies.edit') }}
                </UiButton>
                <UiButton
                  variant="quiet"
                  :busy="busy"
                  :aria-label="t('config.quickReplies.archiveOf', { title: reply.title })"
                  @click="run(actions.archive, reply)"
                >
                  {{ t('config.quickReplies.archive') }}
                </UiButton>
              </template>
              <UiButton
                v-else
                variant="quiet"
                :busy="busy"
                :aria-label="t('config.quickReplies.restoreOf', { title: reply.title })"
                @click="run(actions.restore, reply)"
              >
                {{ t('config.quickReplies.restore') }}
              </UiButton>
              <UiButton
                v-if="offersHistory(reply)"
                variant="quiet"
                :aria-label="t('config.quickReplies.historyOf', { title: reply.title })"
                @click="historyOf = reply"
              >
                {{ t('config.quickReplies.historyAction') }}
              </UiButton>
              <UiButton
                v-if="canDeleteQuickReply(reply)"
                variant="quiet"
                :aria-label="t('config.quickReplies.removeOf', { title: reply.title })"
                @click="askDelete(reply)"
              >
                {{ t('config.quickReplies.remove') }}
              </UiButton>
            </div>
          </div>
          <p
            v-if="topicsOf(reply).length > 0"
            class="qr__topics"
          >
            {{ t('config.quickReplies.topicsOf', { topics: topicsOf(reply).join(', ') }) }}
          </p>
          <p class="qr__text">
            {{ reply.text === '' ? t('config.quickReplies.noText') : wordsOfMarkdown(reply.text) }}
          </p>
        </li>
      </ul>
    </template>

    <UiDialog
      :open="historyOf !== undefined"
      :title="t('config.quickReplies.history.title', { title: historyOf?.title ?? '' })"
      @close="historyOf = undefined"
    >
      <QuickReplyHistory
        v-if="historyOf !== undefined"
        :reply-id="historyOf.id"
        :agents="agents"
        :load="actions.history"
      />
    </UiDialog>

    <ConfigDialog
      :open="pendingDelete !== undefined"
      :title="t('config.quickReplies.delete.title', { title: pendingDelete?.title ?? '' })"
      :submit-label="t('config.quickReplies.delete.confirm')"
      :busy="busy"
      :error="deleteError"
      @submit="confirmDelete"
      @close="pendingDelete = undefined"
    >
      <div
        v-if="pendingDelete !== undefined"
        class="qr__delete"
        data-part="quick-reply-delete-dialog"
      >
        <p>{{ pendingDelete.scope === 'PERSONAL' ? t('config.quickReplies.delete.textPersonal') : t('config.quickReplies.delete.text') }}</p>
        <p>{{ t('config.quickReplies.delete.sentStay') }}</p>
      </div>
    </ConfigDialog>
  </section>
</template>

<style scoped>
.qr {
  display: grid;
  gap: var(--space-4);
  max-width: 56rem;
  min-width: 0;
}

.qr__bar {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2) var(--space-4);
  align-items: end;
}

.qr__search {
  flex: 1 1 16rem;
  min-width: 0;
}

.qr__count {
  margin: 0;
  font-size: var(--text-sm);
  font-weight: 600;
}

.qr__error {
  margin: 0;
  padding: var(--space-2) var(--space-3);
  font-weight: 600;
  color: var(--color-ink);
  background: var(--color-error-bg);
  border: 1px solid var(--color-error-line);
  border-radius: var(--radius-sm);
}

.qr__list {
  display: grid;
  gap: var(--space-3);
  margin: 0;
  padding: 0;
  list-style: none;
}

.qr__item {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3);
  background: var(--color-surface);
  border: 1px solid var(--color-line);
  border-radius: var(--radius-md);
}

.qr__item[data-archived='true'] {
  background: var(--color-surface-sunken);
}

.qr__head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  justify-content: space-between;
}

.qr__label {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
  min-width: 0;
}

.qr__label .cfg-tag {
  margin-inline-start: 0;
}

.qr__name {
  margin: 0;
  font-size: var(--text-base);
  overflow-wrap: anywhere;
}

.qr__shortcut {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.qr__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1);
}

.qr__topics {
  margin: 0;
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.qr__text {
  display: -webkit-box;
  margin: 0;
  overflow: hidden;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
}

.qr__delete p {
  margin: 0 0 var(--space-2);
}
</style>
