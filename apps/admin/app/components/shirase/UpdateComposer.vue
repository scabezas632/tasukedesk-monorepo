<script setup lang="ts">
import type { BulletinStage } from '../../utils/bulletins';
import { computed, nextTick, onMounted, ref, useId, useTemplateRef, watch } from 'vue';
import type { Bulletin } from '@tasuke/sdk';
import type { SubmitBulletin } from '../../composables/useBulletins';
import { BULLETIN_TEXT_MAX, closesBulletin, STAGE_ICONS, STAGES } from '../../utils/bulletins';
import { formatWeekday } from '../../utils/format';
import { unseenUntil } from '../../utils/maintenance';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';

/**
 * ADR-0173 §2: one more update of an open bulletin: the stage it sets (any of its kind, back included) and what the customers read. The last one closes it, and the button says
 * so. What is typed stays whatever the bulletin read again says. Its foot says who reads the update once it is published, which for a maintenance its stage may change.
 */
const props = defineProps<{ bulletin: Bulletin; submit: SubmitBulletin; now: number; focus?: boolean }>();
const emit = defineEmits<{ dirty: [dirty: boolean] }>();
const { t, te, locale } = useI18n();
const id = useId();

const picked = ref<BulletinStage>();
const stage = computed(() => picked.value ?? props.bulletin.stage);
const text = ref('');
const busy = ref(false);
const code = ref<string>();
const missing = ref(false);
watch(text, (value) => emit('dirty', value.trim() !== ''), { immediate: true });

const field = useTemplateRef<{ control: HTMLTextAreaElement | null }>('field');
onMounted(async () => {
  if (!props.focus) return;
  await nextTick();
  field.value?.control?.focus();
});
/** Takes the stage that the page suggests, and leaves its message to be written. */
function pick(suggested: BulletinStage): void {
  picked.value = suggested;
  field.value?.control?.focus();
}
defineExpose({ pick });

const seeing = computed(() => props.bulletin.widgets.filter((widget) => widget.componentIds.length > 0));
const seen = computed(() => {
  const [only] = seeing.value;
  const onPage = props.bulletin.statusPages.some((page) => page.shown);
  if (only === undefined && !onPage) return t('shirase.bulletins.detail.seenNone');
  const unseen = stage.value === 'IN_PROGRESS' ? undefined : unseenUntil(props.bulletin, props.now);
  if (unseen !== undefined) return closesBulletin(stage.value) ? t('shirase.bulletins.detail.seenNever') : t('shirase.bulletins.detail.seenLater', { day: formatWeekday(unseen, locale.value) });
  if (only === undefined) return t('shirase.bulletins.detail.seenOnPage');
  const count = props.bulletin.companies?.length;
  const companies = count === undefined ? t('shirase.bulletins.detail.seenAll') : t('shirase.bulletins.detail.seenSome', { count }, count);
  const widgets =
    seeing.value.length === 1
      ? t('shirase.bulletins.detail.seenOne', { widget: t('shirase.components.widget', { name: only.name }), companies })
      : t('shirase.bulletins.detail.seenMany', { count: seeing.value.length, companies });
  return onPage ? `${widgets} ${t('shirase.bulletins.detail.seenOnPageToo')}` : widgets;
});

async function publish(): Promise<void> {
  if (busy.value) return;
  missing.value = text.value.trim() === '';
  if (missing.value) {
    field.value?.control?.focus();
    return;
  }
  busy.value = true;
  code.value = undefined;
  const outcome = await props.submit({ kind: 'post', id: props.bulletin.id, body: { expectedVersion: props.bulletin.version, stage: stage.value, text: text.value.trim() } });
  busy.value = false;
  if (!outcome.ok) {
    code.value = outcome.code;
    return;
  }
  text.value = '';
  picked.value = undefined;
}
</script>

<template>
  <section
    class="cfg-card composer"
    data-part="composer"
  >
    <h2>{{ t('shirase.bulletins.detail.compose') }}</h2>
    <fieldset class="composer__stages">
      <legend>{{ t('shirase.bulletins.detail.stage') }}</legend>
      <label
        v-for="option in STAGES[bulletin.kind]"
        :key="option"
        class="composer__stage"
        :class="{ 'composer__stage--on': stage === option }"
      >
        <input
          class="sr-only"
          type="radio"
          :name="id"
          :value="option"
          :checked="stage === option"
          @change="picked = option"
        >
        <UiIcon
          :name="STAGE_ICONS[option]"
          :size="16"
        />
        {{ t(`shirase.bulletins.stage.${option}`) }}
      </label>
    </fieldset>
    <UiInput
      ref="field"
      v-model="text"
      multiline
      :rows="4"
      :label="t('shirase.bulletins.detail.message')"
      :error="missing ? t('shirase.bulletins.detail.messageRequired') : undefined"
      :maxlength="BULLETIN_TEXT_MAX"
    />
    <UiNotice
      v-if="code"
      tone="error"
    >
      {{ t(code === 'CONCURRENT_MODIFICATION' ? 'shirase.bulletins.detail.conflict' : problemMessageKey(code, (key) => te(key))) }}
    </UiNotice>
    <div class="composer__foot">
      <p class="cfg-muted composer__seen">
        <UiIcon
          name="eye"
          :size="16"
        />{{ seen }}
      </p>
      <UiButton
        data-part="publish-update"
        :busy="busy"
        @click="publish"
      >
        <UiIcon name="send" />{{ t(closesBulletin(stage) ? `shirase.bulletins.detail.publishLast.${bulletin.kind}` : 'shirase.bulletins.detail.publish') }}
      </UiButton>
    </div>
  </section>
</template>

<style scoped>
.composer {
  display: grid;
  gap: var(--space-3);
}

.composer h2 {
  font-size: var(--text-md);
}

.composer__stages {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.composer__stages legend {
  padding: 0 0 var(--space-1);
  font-size: var(--text-sm);
  font-weight: 600;
}

.composer__stage {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--tap);
  padding: 0 var(--space-3);
  border: 1px solid var(--color-line-strong);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.composer__stage--on {
  font-weight: 700;
  background: var(--color-selected);
  border-color: var(--color-action-text);
}

.composer__stage:has(:focus-visible) {
  outline: var(--focus-ring);
}

.composer__foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-3);
}

.composer__seen {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  font-size: var(--text-sm);
}

@media (max-width: 47.99rem) {
  .composer__stage {
    flex: 1 1 40%;
  }

  .composer__foot > * {
    flex: 1 1 100%;
  }
}
</style>
