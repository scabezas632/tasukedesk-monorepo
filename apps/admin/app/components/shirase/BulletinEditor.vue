<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue';
import type { Bulletin, ServiceCatalog } from '@tasuke/sdk';
import type { BulletinAction, BulletinOutcome, SubmitBulletin } from '../../composables/useBulletins';
import { BULLETIN_TEXT_MAX, BULLETIN_TITLE_MAX, draftForm, draftRequest, formOfBulletin, instantOf, onlyCompanies, previewWidgets, spansGroups, STAGES } from '../../utils/bulletins';
import type { BulletinKind, DraftForm } from '../../utils/bulletins';
import { displayTimeZone, formatDateTime } from '../../utils/format';
import { windowProblems } from '../../utils/maintenance';
import { problemMessageKey } from '../../utils/problem';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import BulletinHead from './BulletinHead.vue';
import ChoiceField from './ChoiceField.vue';
import CompanyField from './CompanyField.vue';
import ComponentPicker from './ComponentPicker.vue';
import CustomerPreview from './CustomerPreview.vue';
import PublishDialog from './PublishDialog.vue';
import WindowField from './WindowField.vue';

/**
 * ADR-0173 §2: the draft of an incident or a maintenance, a new one or a saved one; its first question is which. A title is all it takes to save it; publishing is of who
 * publishes. What was typed is this screen's: the bulletin read again only gives the version the next change names, and nothing is sent again by itself. When somebody else saved
 * it first, the notice says that saving now keeps this text, and offers theirs instead. `agentName` is who is reminded of the hours of a maintenance, if they publish it.
 */
const props = defineProps<{ bulletin?: Bulletin | undefined; catalog: ServiceCatalog; publishes: boolean; agentName: string; submit: SubmitBulletin; now: number }>();
const emit = defineEmits<{ saved: [id: string]; published: [id: string]; discarded: []; dirty: [dirty: boolean]; show: [] }>();
const { t, te } = useI18n();

const zone = displayTimeZone();
const start = props.bulletin === undefined ? draftForm(props.now, zone, 'INCIDENT') : formOfBulletin(props.bulletin, zone);
const form = ref<DraftForm>(start);
const saved = ref(JSON.stringify(start));
const dirty = computed(() => JSON.stringify(form.value) !== saved.value);
watch(dirty, (value) => emit('dirty', value), { immediate: true });

const kinds = computed(() => (['INCIDENT', 'MAINTENANCE'] as const).map((kind) => ({ value: kind, label: t(`shirase.bulletins.editor.kind.${kind}.name`), note: t(`shirase.bulletins.editor.kind.${kind}.note`) })));
/** What was typed stays. A maintenance has no start of its own to give to an incident, which offers this moment. */
function setKind(kind: string): void {
  const { day, time } = form.value.day === '' && form.value.time === '' ? draftForm(props.now, zone, 'INCIDENT') : form.value;
  form.value = { ...form.value, kind: kind as BulletinKind, day, time };
}

const busy = ref(false);
const code = ref<string>();
const savedAt = ref<string>();

/** What it was last checked for: saving asks for less than publishing. Each problem goes away as it is put right. */
const checked = ref<'SAVE' | 'PUBLISH'>();
const problems = computed(() => {
  const { kind, title, text, components, companyIds, day, time, window } = form.value;
  const publishing = checked.value === 'PUBLISH';
  const starts = kind === 'INCIDENT' ? instantOf(day, time, zone) : null;
  return {
    title: checked.value !== undefined && title.trim() === '',
    incomplete: publishing && (components.length === 0 || text.trim() === ''),
    // The clock of the panel moves every half a minute.
    startsLater: publishing && starts !== null && Date.parse(starts) > props.now + 60_000,
    companies: publishing && companyIds?.length === 0,
    window: checked.value === undefined || kind === 'INCIDENT' ? {} : windowProblems(window, zone, publishing ? { whole: true, after: props.now } : {}),
  };
});
const root = useTemplateRef<HTMLElement>('root');
/** Takes the agent to what has to be put right: the first field with a problem, or the notice, which from the foot of a phone is out of sight. */
async function pointOut(): Promise<void> {
  await nextTick();
  const field = root.value?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"] input:checked');
  if (field) field.focus();
  else root.value?.querySelector('[data-part="notice"]')?.scrollIntoView({ block: 'nearest' });
}

/** Whether it can be saved, or taken to the publish dialog; if not, it says why. */
function passes(what: 'SAVE' | 'PUBLISH'): boolean {
  checked.value = what;
  const { window, ...others } = problems.value;
  if (Object.values(others).includes(true) || Object.keys(window).length > 0) {
    void pointOut();
    return false;
  }
  checked.value = undefined;
  return true;
}

/** The id of the draft once it has one: a new one gets it on its first saving. */
const createdId = ref<string>();
const id = computed(() => props.bulletin?.id ?? createdId.value);

async function send(action: BulletinAction): Promise<BulletinOutcome> {
  code.value = undefined;
  const outcome = await props.submit(action);
  if (!outcome.ok) {
    code.value = outcome.code;
    void pointOut();
  }
  return outcome;
}

/** Saves what is on screen; `undefined` when the API refused. */
async function store(): Promise<{ id: string; version: number } | undefined> {
  const body = draftRequest(form.value, zone);
  const sent = JSON.stringify(form.value);
  const current = id.value;
  // A draft created here but not read yet has the version it was created with.
  const version = props.bulletin?.version ?? createdVersion;
  const outcome = current === undefined ? await send({ kind: 'create', body }) : await send({ kind: 'draft', id: current, body: { expectedVersion: version, ...body } });
  if (!outcome.ok) return undefined;
  saved.value = sent;
  savedAt.value = formatDateTime(new Date(props.now).toISOString(), 'es', zone).slice(-5);
  if (current === undefined) createdId.value = outcome.id;
  createdVersion = outcome.version ?? version;
  return { id: (current ?? outcome.id)!, version: createdVersion };
}
let createdVersion = 1;

async function save(): Promise<void> {
  if (busy.value || !passes('SAVE')) return;
  busy.value = true;
  const stored = await store();
  busy.value = false;
  if (stored !== undefined) emit('saved', stored.id);
}

const reviewing = ref(false);
async function review(): Promise<void> {
  if (busy.value || !passes('PUBLISH')) return;
  busy.value = true;
  const stored = await store();
  busy.value = false;
  // The dialog speaks of the answer of the API: without the version just saved read back, it says nothing.
  if (stored === undefined) return;
  if (props.bulletin?.version === stored.version) reviewing.value = true;
  else code.value = 'UNKNOWN';
}

/** «Seguir editando»: a new one is now a saved draft with its own address. */
function closeReview(): void {
  reviewing.value = false;
  if (createdId.value !== undefined) emit('saved', createdId.value);
}

async function publish(): Promise<void> {
  const current = props.bulletin;
  if (busy.value || current === undefined) return;
  busy.value = true;
  const outcome = await send({ kind: 'publish', id: current.id, body: { expectedVersion: current.version } });
  busy.value = false;
  reviewing.value = false;
  if (outcome.ok) emit('published', current.id);
}

const discarding = ref(false);
async function discard(): Promise<void> {
  const current = props.bulletin;
  if (busy.value || current === undefined) return;
  busy.value = true;
  const outcome = await send({ kind: 'discard', id: current.id, body: { expectedVersion: current.version } });
  busy.value = false;
  if (!outcome.ok) return;
  discarding.value = false;
  saved.value = JSON.stringify(form.value);
  emit('discarded');
}

const stageOptions = computed(() => STAGES.INCIDENT.filter((stage) => stage !== 'RESOLVED').map((stage) => ({ value: stage, label: t(`shirase.bulletins.stage.${stage}`) })));
const setStage = (stage: string): void => {
  form.value.stage = stage as DraftForm['stage'];
};
/** What refused the change: one that lost to whoever published it is told as published, since there is no draft left to save. */
const refusal = computed(() => (code.value === 'CONCURRENT_MODIFICATION' && (props.bulletin?.publishedAt ?? null) !== null ? 'BULLETIN_PUBLISHED' : code.value));
const message = computed(() => {
  if (problems.value.incomplete) return t('shirase.bulletins.editor.incomplete');
  if (refusal.value === 'CONCURRENT_MODIFICATION') return t('shirase.bulletins.editor.conflict');
  return refusal.value === undefined ? undefined : t(problemMessageKey(refusal.value, (key) => te(key)));
});

function takeTheirs(): void {
  if (props.bulletin === undefined) return;
  form.value = formOfBulletin(props.bulletin, zone);
  saved.value = JSON.stringify(form.value);
  code.value = undefined;
}

const ids = computed(() => form.value.components.map((component) => component.componentId));
const seeing = computed(() => previewWidgets(props.catalog, ids.value).filter((widget) => widget.componentIds.length > 0));
const who = computed(() => {
  if (ids.value.length === 0) return t('shirase.bulletins.editor.pickFirst');
  const [first] = seeing.value;
  if (first === undefined) return t('shirase.bulletins.editor.nobody');
  const widgets =
    seeing.value.length === 1 ? t('shirase.bulletins.editor.onlyWidget', { widget: t('shirase.components.widget', { name: first.name }) }) : t('shirase.bulletins.editor.manyWidgets', { count: seeing.value.length });
  const only = onlyCompanies(form.value.companyIds?.length ?? null, t);
  return only === undefined ? widgets : `${widgets} ${only}.`;
});
const previewing = ref(false);
</script>

<template>
  <div
    ref="root"
    class="editor"
  >
    <BulletinHead
      :overline="t('shirase.bulletins.title')"
      :title="t(`shirase.bulletins.editor.${bulletin ? 'editTitle' : 'newTitle'}.${form.kind}`)"
    >
      <span
        v-if="savedAt"
        class="cfg-muted editor__saved"
        role="status"
        data-part="saved-at"
      >{{ t('shirase.bulletins.editor.savedAt', { time: savedAt }) }}</span>
      <UiButton
        variant="secondary"
        data-part="save"
        :busy="busy"
        @click="save"
      >
        {{ t('shirase.bulletins.editor.save') }}
      </UiButton>
      <UiButton
        v-if="publishes"
        class="editor__wide"
        data-part="review"
        :busy="busy"
        @click="review"
      >
        {{ t('shirase.bulletins.editor.review') }}
      </UiButton>
    </BulletinHead>
    <p
      v-if="!publishes"
      class="cfg-muted"
    >
      {{ t('shirase.bulletins.editor.whoPublishes') }}
    </p>
    <UiNotice
      v-if="message"
      tone="error"
      data-part="notice"
    >
      {{ message }}
      <template
        v-if="refusal === 'BULLETIN_PUBLISHED' || refusal === 'CONCURRENT_MODIFICATION'"
        #actions
      >
        <UiButton
          v-if="refusal === 'BULLETIN_PUBLISHED'"
          variant="secondary"
          data-part="see-it"
          @click="$emit('show')"
        >
          {{ t('shirase.bulletins.editor.seeIt') }}
        </UiButton>
        <UiButton
          v-else
          variant="secondary"
          data-part="take-theirs"
          @click="takeTheirs"
        >
          {{ t('shirase.bulletins.editor.takeTheirs') }}
        </UiButton>
      </template>
    </UiNotice>

    <div class="editor__columns">
      <div class="cfg-card editor__sheet">
        <ChoiceField
          row
          :legend="t('shirase.bulletins.editor.kind.question')"
          :options="kinds"
          :model-value="form.kind"
          @update:model-value="setKind"
        />
        <section class="block">
          <h2 class="block__title">
            <span
              class="block__number"
              aria-hidden="true"
            >1</span>{{ t(`shirase.bulletins.editor.what.${form.kind}`) }}
          </h2>
          <div class="block__body">
            <ComponentPicker
              v-model="form.components"
              :catalog="catalog"
              :named="bulletin?.components"
              :planned="form.kind === 'MAINTENANCE'"
            />
            <UiNotice
              v-if="spansGroups(catalog, ids)"
              tone="warning"
              data-part="systems"
            >
              {{ t('shirase.bulletins.editor.systems') }}
            </UiNotice>
          </div>
        </section>
        <section class="block">
          <h2 class="block__title">
            <span
              class="block__number"
              aria-hidden="true"
            >2</span>{{ t('shirase.bulletins.editor.say') }}
          </h2>
          <div class="block__body">
            <UiInput
              v-model="form.title"
              data-part="title"
              :label="t('shirase.bulletins.editor.titleLabel')"
              :hint="t(`shirase.bulletins.editor.titleHint.${form.kind}`)"
              :error="problems.title ? t('shirase.bulletins.editor.titleRequired') : undefined"
              :maxlength="BULLETIN_TITLE_MAX"
            />
            <UiInput
              v-model="form.text"
              data-part="message"
              multiline
              :rows="4"
              :label="t('shirase.bulletins.editor.message')"
              :hint="t('shirase.bulletins.editor.messageHint')"
              :maxlength="BULLETIN_TEXT_MAX"
            />
          </div>
        </section>
        <section class="block">
          <h2 class="block__title">
            <span
              class="block__number"
              aria-hidden="true"
            >3</span>{{ t(`shirase.bulletins.editor.since.${form.kind}`) }}
          </h2>
          <div class="block__body">
            <WindowField
              v-if="form.kind === 'MAINTENANCE'"
              v-model="form.window"
              :problems="problems.window"
              :now="now"
              :reminds="publishes ? agentName : t('shirase.bulletins.editor.window.whoPublishes')"
            />
            <div
              v-else
              class="block__since"
            >
              <UiSelect
                :label="t('shirase.bulletins.editor.stage')"
                :model-value="form.stage"
                :options="stageOptions"
                @update:model-value="setStage"
              />
              <UiInput
                v-model="form.day"
                type="date"
                :label="t('shirase.bulletins.editor.day')"
              />
              <UiInput
                v-model="form.time"
                type="time"
                :label="t('shirase.bulletins.editor.time')"
                :error="problems.startsLater ? t('shirase.bulletins.editor.startsLater') : undefined"
              />
            </div>
            <CompanyField
              v-model="form.companyIds"
              :named="bulletin?.companies"
              :error="problems.companies ? t('shirase.bulletins.editor.companies.required') : undefined"
            />
          </div>
        </section>
        <p
          v-if="bulletin"
          class="editor__discard"
        >
          <UiButton
            variant="quiet"
            data-part="discard"
            @click="discarding = true"
          >
            <UiIcon name="trash" />{{ t('shirase.bulletins.editor.discard') }}
          </UiButton>
        </p>
      </div>
      <CustomerPreview
        class="editor__preview"
        :catalog="catalog"
        :form="form"
        :now="now"
      />
    </div>

    <div class="editor__foot">
      <p class="cfg-muted editor__who">
        <UiIcon
          name="eye"
          :size="16"
        />{{ who }}
      </p>
      <div class="editor__foot-actions">
        <UiButton
          variant="secondary"
          data-part="preview-button"
          @click="previewing = true"
        >
          <UiIcon name="eye" />{{ t('shirase.bulletins.editor.previewButton') }}
        </UiButton>
        <UiButton
          v-if="publishes"
          data-part="review-phone"
          :busy="busy"
          @click="review"
        >
          {{ t('shirase.bulletins.editor.review') }}
        </UiButton>
      </div>
    </div>

    <UiDialog
      :open="previewing"
      :title="t('shirase.bulletins.editor.preview')"
      sheet
      @close="previewing = false"
    >
      <CustomerPreview
        v-if="previewing"
        class="editor__sheet"
        :catalog="catalog"
        :form="form"
        :now="now"
      />
    </UiDialog>
    <PublishDialog
      :open="reviewing"
      :bulletin="bulletin"
      :busy="busy"
      :now="now"
      @publish="publish"
      @close="closeReview"
    />
    <ConfigDialog
      :open="discarding"
      :title="t('shirase.bulletins.editor.discardTitle')"
      :submit-label="t('shirase.bulletins.editor.discard')"
      :busy="busy"
      @submit="discard"
      @close="discarding = false"
    >
      <p>{{ t('shirase.bulletins.editor.discardText') }}</p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.editor {
  display: grid;
  gap: var(--space-4);
}

.editor__saved {
  font-size: var(--text-sm);
}

.editor__columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 25rem);
  align-items: start;
  gap: var(--space-5);
}

.editor__sheet {
  display: grid;
  gap: var(--space-5);
}

.block {
  display: grid;
  gap: var(--space-3);
}

.block__title {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  font-size: var(--text-md);
}

.block__number {
  display: grid;
  flex: none;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  font-size: var(--text-sm);
  color: var(--color-action-ink);
  background: var(--color-action);
  border-radius: 50%;
}

.block__body {
  display: grid;
  gap: var(--space-4);
  min-width: 0;
  padding-inline-start: calc(1.75rem + var(--space-3));
}

.block__since {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  align-items: start;
  gap: var(--space-3);
}

.editor__discard {
  display: flex;
  justify-content: flex-end;
}

.editor__preview {
  position: sticky;
  top: var(--space-4);
}

.editor__foot {
  display: none;
}

/* In a column a select keeps the width of its words: here it stands beside two inputs and is their size. */
.block__since :deep(.field__control) {
  align-self: stretch;
  min-height: var(--tap);
}

/* The sheet of the phone already says it in its title. */
.editor__sheet :deep(.preview__head h2) {
  display: none;
}

@media (max-width: 63.99rem) {
  .editor__columns {
    grid-template-columns: minmax(0, 1fr);
  }

  .editor__preview,
  .editor__wide {
    display: none;
  }

  /* The foot of a phone: who will see it, and the two things to do about it, always in reach. */
  .editor__foot {
    position: sticky;
    bottom: 0;
    z-index: 1;
    display: grid;
    gap: var(--space-2);
    margin: 0 calc(var(--space-3) * -1) calc(var(--space-6) * -1);
    padding: var(--space-3);
    background: var(--color-surface);
    border-top: 1px solid var(--color-line);
  }

  .editor__who {
    display: flex;
    align-items: flex-start;
    gap: var(--space-2);
    font-size: var(--text-sm);
  }

  .editor__foot-actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .editor__foot-actions > * {
    flex: 1 1 auto;
  }
}

@media (max-width: 47.99rem) {
  .block__body {
    padding-inline-start: 0;
  }
}
</style>
