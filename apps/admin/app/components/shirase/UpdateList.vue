<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import type { Bulletin, BulletinUpdate } from '@tasuke/sdk';
import type { SubmitBulletin } from '../../composables/useBulletins';
import { BULLETIN_TEXT_MAX, momentWords, STAGE_ICONS } from '../../utils/bulletins';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/** ADR-0173 §2: the updates of an incident, the newest first; who publishes corrects a text in place, which shows «Editada» from then on. */
const props = defineProps<{ bulletin: Bulletin; publishes: boolean; submit: SubmitBulletin; now: number }>();
const emit = defineEmits<{ dirty: [dirty: boolean] }>();
const { t, te, locale } = useI18n();

const updates = computed(() => [...props.bulletin.updates].reverse());
/** `version` is the one read when the correction was opened: what somebody else changes meanwhile is not written over without saying. */
const editing = ref<{ id: string; text: string; original: string; version: number }>();
const busy = ref(false);
const code = ref<string>();
watch(
  () => editing.value !== undefined && editing.value.text !== editing.value.original,
  (value) => emit('dirty', value),
  { immediate: true },
);

const root = useTemplateRef<HTMLElement>('root');
const field = ref<{ control: HTMLTextAreaElement | null }>();
const setField = (element: unknown): void => {
  field.value = element as { control: HTMLTextAreaElement | null } | undefined;
};

async function open(update: BulletinUpdate): Promise<void> {
  code.value = undefined;
  editing.value = { id: update.id, text: update.text, original: update.text, version: props.bulletin.version };
  await nextTick();
  field.value?.control?.focus();
}

/** The focus goes back to the button the correction was opened with. */
async function close(): Promise<void> {
  const id = editing.value?.id;
  editing.value = undefined;
  await nextTick();
  root.value?.querySelector<HTMLElement>(`[data-update="${id ?? ''}"]`)?.focus();
}

async function save(): Promise<void> {
  const current = editing.value;
  if (busy.value || current === undefined || current.text.trim() === '') return;
  if (current.text.trim() === current.original) return close();
  busy.value = true;
  code.value = undefined;
  const outcome = await props.submit({ kind: 'correct', id: props.bulletin.id, updateId: current.id, body: { expectedVersion: current.version, text: current.text.trim() } });
  busy.value = false;
  if (outcome.ok) return close();
  code.value = outcome.code;
  current.version = props.bulletin.version;
}

const when = (update: BulletinUpdate): string => `${momentWords(update.at, props.now, locale.value)}, ${update.author.displayName ?? t('shirase.bulletins.someone')}`;
</script>

<template>
  <section
    ref="root"
    class="cfg-card updates"
  >
    <h2>{{ t('shirase.bulletins.detail.updates') }}</h2>
    <ol class="updates__list">
      <li
        v-for="update in updates"
        :key="update.id"
        class="update"
        data-part="update"
      >
        <span
          class="update__mark"
          aria-hidden="true"
        >
          <UiIcon
            :name="STAGE_ICONS[update.stage]"
            :size="16"
          />
        </span>
        <div class="update__body">
          <p class="update__line">
            <span class="cfg-strong">{{ t(`shirase.bulletins.stage.${update.stage}`) }}</span>
            <span class="cfg-muted update__when">{{ when(update) }}</span>
            <span
              v-if="update.editedAt"
              class="cfg-muted update__when"
            >{{ t('shirase.bulletins.detail.edited') }}</span>
          </p>
          <div
            v-if="editing?.id === update.id"
            class="update__edit"
            data-part="correction"
          >
            <UiInput
              :ref="setField"
              v-model="editing.text"
              multiline
              :label="t('shirase.bulletins.detail.correctText')"
              :maxlength="BULLETIN_TEXT_MAX"
            />
            <UiNotice
              v-if="code"
              tone="error"
            >
              {{ t(code === 'CONCURRENT_MODIFICATION' ? 'shirase.bulletins.detail.conflict' : problemMessageKey(code, (key) => te(key))) }}
              <template v-if="update.text !== editing.original">
                {{ t('shirase.bulletins.detail.readsNow', { text: update.text }) }}
              </template>
            </UiNotice>
            <p class="update__actions">
              <UiButton
                variant="secondary"
                data-part="save-correction"
                :busy="busy"
                @click="save"
              >
                {{ t('shirase.bulletins.detail.save') }}
              </UiButton>
              <UiButton
                variant="quiet"
                @click="close"
              >
                {{ t('common.cancel') }}
              </UiButton>
            </p>
          </div>
          <p
            v-else
            class="update__text"
          >
            {{ update.text }}
          </p>
        </div>
        <UiButton
          v-if="publishes && editing?.id !== update.id"
          variant="icon"
          data-part="correct"
          :data-update="update.id"
          :aria-label="t('shirase.bulletins.detail.correctAt', { time: momentWords(update.at, now, locale) })"
          :title="t('shirase.bulletins.detail.correct')"
          @click="open(update)"
        >
          <UiIcon name="edit" />
        </UiButton>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.updates {
  display: grid;
  gap: var(--space-3);
}

.updates h2 {
  font-size: var(--text-md);
}

.updates__list {
  margin: 0;
  padding: 0;
  list-style: none;
}

.update {
  position: relative;
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding-bottom: var(--space-3);
}

/* The thread from one update to the one before it. */
.update:not(:last-child)::before {
  content: '';
  position: absolute;
  top: 2rem;
  bottom: 0;
  left: 1rem;
  border-left: 1px solid var(--color-line);
}

.update__mark {
  display: grid;
  flex: none;
  place-items: center;
  width: 2rem;
  height: 2rem;
  border: 1px solid var(--color-line-strong);
  border-radius: 50%;
}

.update__body {
  display: grid;
  flex: 1;
  gap: var(--space-1);
  min-width: 0;
}

.update__line {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: var(--space-1) var(--space-2);
  padding-top: var(--space-1);
}

.update__when {
  font-size: var(--text-sm);
}

.update__text {
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.update__edit {
  display: grid;
  gap: var(--space-2);
}

.update__actions {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}
</style>
