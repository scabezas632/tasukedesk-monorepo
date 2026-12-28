<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { Bulletin, ServiceCatalog } from '@tasuke/sdk';
import type { BulletinAction, BulletinOutcome, SubmitBulletin } from '../../composables/useBulletins';
import { useMediaQuery } from '../../composables/useMediaQuery';
import { useServiceChoices } from '../../composables/useServiceChoices';
import type { RememberServices } from '../../composables/useServiceChoices';
import {
  BULLETIN_TEXT_MAX,
  BULLETIN_TITLE_MAX,
  catalogEntries,
  componentLabel,
  draftForm,
  draftRequest,
  formOfBulletin,
  instantOf,
  onlyCompanies,
  onStatusPage,
  previewWidgets,
  spansGroups,
  STAGES,
} from '../../utils/bulletins';
import type { BulletinKind, DraftForm } from '../../utils/bulletins';
import { displayTimeZone, formatDateTime } from '../../utils/format';
import { windowProblems } from '../../utils/maintenance';
import { wordsForCustomers } from '../../utils/prepared-draft';
import { problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiDialog from '../ui/UiDialog.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiSelect from '../ui/UiSelect.vue';
import AddComponent from './AddComponent.vue';
import BulletinHead from './BulletinHead.vue';
import ChoiceField from './ChoiceField.vue';
import CompanyField from './CompanyField.vue';
import ComponentPicker from './ComponentPicker.vue';
import CustomerPreview from './CustomerPreview.vue';
import DiscardDialog from './DiscardDialog.vue';
import DraftAlerts from './DraftAlerts.vue';
import EditorBlock from './EditorBlock.vue';
import PublishDialog from './PublishDialog.vue';
import SuggestedComponents from './SuggestedComponents.vue';
import UnknownServices from './UnknownServices.vue';
import WindowField from './WindowField.vue';

/**
 * ADR-0173 §2, §6: the draft of an incident or a maintenance, a new one or a saved one; its first question is which, but for the one that an alert left, which is an incident that
 * comes written. A title is all it takes to save one that a person started; publishing is of who publishes.
 * What was typed is this screen's, and nothing is sent again by itself. A draft may change meanwhile (somebody else saved it, another alert came): what is new is taken, and said, only
 * while nothing was typed; else the next change is refused, and the notice says that saving now keeps this text and offers the other instead.
 * On a phone, the one that an alert left is `brief`: what fails, what the customer will read and the way to publish it fit in one screen, and the rest waits folded.
 * `agentName` is who is reminded of the hours of a maintenance, if they publish it. `remember` tells the table of the services what a person said here of them.
 */
const props = defineProps<{ bulletin?: Bulletin | undefined; catalog: ServiceCatalog; publishes: boolean; agentName: string; submit: SubmitBulletin; remember?: RememberServices; now: number }>();
const emit = defineEmits<{ saved: [id: string]; published: [id: string]; discarded: []; dirty: [dirty: boolean]; show: [] }>();
const { t, te } = useI18n();

const zone = displayTimeZone();
const start = props.bulletin === undefined ? draftForm(props.now, zone, 'INCIDENT') : formOfBulletin(props.bulletin, zone);
const form = ref<DraftForm>(start);
const saved = ref(JSON.stringify(start));
/** The version of what is on screen, which the next change names. A newer reading does not move it, so the API refuses to write over what nobody here has seen. */
const version = ref(props.bulletin?.version ?? 1);
/** Nobody wrote it: the monitoring prepared it. */
const prepared = computed(() => props.bulletin?.createdBy === null);
const phone = useMediaQuery('(max-width: 47.99rem)');
const brief = computed(() => phone.value && prepared.value);

const kinds = computed(() => (['INCIDENT', 'MAINTENANCE'] as const).map((kind) => ({ value: kind, label: t(`shirase.bulletins.editor.kind.${kind}.name`), note: t(`shirase.bulletins.editor.kind.${kind}.note`) })));
/** What was typed stays. A maintenance has no start of its own to give to an incident, which offers this moment. */
function setKind(kind: string): void {
  const { day, time } = form.value.day === '' && form.value.time === '' ? draftForm(props.now, zone, 'INCIDENT') : form.value;
  form.value = { ...form.value, kind: kind as BulletinKind, day, time };
}

const entries = computed(() => catalogEntries(props.catalog));
const wordsOf = (components: DraftForm['components']) =>
  wordsForCustomers(components.flatMap(({ componentId }) => [...entries.value, ...(props.bulletin?.components ?? [])].find(({ id: known }) => known === componentId)?.name ?? []));
/** The title and the message that an alert left name the components: each one follows them until a person writes it. */
function setComponents(components: DraftForm['components']): void {
  const { title, text } = form.value;
  const [before, after] = [wordsOf(form.value.components), wordsOf(components)];
  const follow = prepared.value ? { title: title === before.title ? after.title : title, text: text === before.text ? after.text : text } : {};
  form.value = { ...form.value, components, ...follow };
}
const alerts = computed(() => props.bulletin?.alerts ?? null);
const services = useServiceChoices({ alerts: () => alerts.value, components: () => form.value.components, change: setComponents, remember: () => (props.publishes ? props.remember : undefined) });
const { unknown } = services;
const options = computed(() => entries.value.map((entry) => ({ value: entry.id, label: componentLabel(entry) })));
/** What an alert brings to a draft that a person already saved: added here it waits for its impact, like any other that an alert brought. */
const suggestions = computed(() => alerts.value?.suggestions.filter((suggested) => !form.value.components.some(({ componentId }) => componentId === suggested.componentId)) ?? []);
const componentsBlock = useTemplateRef<{ focus: () => void }>('componentsBlock');
/** A suggestion that was answered leaves with its buttons, and on a phone one is added far from the list: the focus goes on to it. */
async function toComponents(): Promise<void> {
  await nextTick();
  componentsBlock.value?.focus();
}
function addComponent(component: DraftForm['components'][number]): void {
  setComponents([...form.value.components, component]);
  void toComponents();
}
async function ignoreSuggested(componentId: string): Promise<BulletinOutcome> {
  const outcome = await props.submit({ kind: 'ignore', id: id.value ?? '', componentId });
  if (outcome.ok) await toComponents();
  return outcome;
}

const dirty = computed(() => JSON.stringify(form.value) !== saved.value || services.pending.value.length > 0);
watch(dirty, (value) => emit('dirty', value), { immediate: true });

const busy = ref(false);
const code = ref<string>();
const savedAt = ref<string>();
/** The content changed on screen by itself, and nothing was typed since. */
const renewed = ref(false);
watch(dirty, (value) => {
  if (value) renewed.value = false;
});

/** What it was last checked for: saving asks for less than publishing. Each problem goes away as it is put right. */
const checked = ref<'SAVE' | 'PUBLISH'>();
const problems = computed(() => {
  const { kind, title, text, components, companyIds, day, time, window } = form.value;
  const publishing = checked.value === 'PUBLISH';
  const starts = kind === 'INCIDENT' ? instantOf(day, time, zone) : null;
  return {
    // What an alert is of is an incident: it may come while a maintenance is being written.
    kind: kind === 'MAINTENANCE' && alerts.value !== null,
    impacts: publishing && kind === 'INCIDENT' && components.some(({ impact }) => impact === null),
    // The one of an alert may wait without a title, as it came.
    title: title.trim() === '' && (publishing || (checked.value === 'SAVE' && !prepared.value)),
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
  const field = root.value?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]');
  if (field) (field.querySelector<HTMLElement>('input:checked') ?? field.querySelector<HTMLElement>('input') ?? field).focus();
  else root.value?.querySelector('[data-part="notice"], [data-part="renewed"]')?.scrollIntoView({ block: 'nearest' });
}

/** `brief`: what the customer will read is read, and opens to be written when somebody asks or a word is missing; from then on it stays open. Without a component it has no words to miss: they come with it. */
const writing = ref(false);
const lacking = computed(() => {
  const { title, text, components } = form.value;
  const blank = [title, text].filter((words) => words.trim() === '').length;
  return problems.value.title || blank === 1 || (blank === 2 && components.length > 0);
});
watch(lacking, (value) => (writing.value ||= value), { immediate: true });
const reading = computed(() => brief.value && !writing.value);
async function write(): Promise<void> {
  writing.value = true;
  await nextTick();
  root.value?.querySelector<HTMLElement>('[data-part="title"] input')?.focus();
}
/** `brief`: the stage, the hour, who it is for and other components, folded until they are asked for or one of them has to be put right. */
const more = ref(false);

/** Whether it can be saved, or taken to the publish dialog; if not, it says why. */
function passes(what: 'SAVE' | 'PUBLISH'): boolean {
  checked.value = what;
  const { window, ...others } = problems.value;
  if (others.startsLater || others.companies) more.value = true;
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

/** Why there is no draft left here, once it was read: somebody else published it, discarded it or joined it with another. Not while a change of this screen, which may be what did it, is on its way. */
const ended = computed(() => {
  if (busy.value || !props.bulletin) return undefined;
  const { publishedAt, discarded } = props.bulletin;
  if (publishedAt !== null) return 'BULLETIN_PUBLISHED';
  if (discarded === null) return undefined;
  return discarded.into === null ? 'BULLETIN_DISCARDED' : 'JOINED';
});
const WAYS = { BULLETIN_PUBLISHED: 'seeIt', BULLETIN_DISCARDED: 'seeDraft', JOINED: 'seeJoined' } as const;

function take(read: Bulletin): void {
  form.value = formOfBulletin(read, zone);
  saved.value = JSON.stringify(form.value);
  version.value = read.version;
  checked.value = undefined;
  code.value = undefined;
}
/** A newer reading is taken while nothing was typed: a draft that nobody saved follows its alerts, and what one sees is what one publishes. */
function follow(): void {
  const read = props.bulletin;
  if (busy.value || read === undefined || read.version <= version.value || ended.value !== undefined || dirty.value) return;
  take(read);
  renewed.value = true;
}
watch(() => props.bulletin, follow);

/** The end of a change that did not take the agent elsewhere. What was read meanwhile is looked at now, and after a refusal the next change is over what the notice speaks of. */
function settle(): void {
  busy.value = false;
  follow();
  if (code.value === 'CONCURRENT_MODIFICATION') version.value = Math.max(version.value, props.bulletin?.version ?? 1);
  if (code.value !== undefined || renewed.value) void pointOut();
}

async function send(action: BulletinAction): Promise<BulletinOutcome> {
  code.value = undefined;
  renewed.value = false;
  const outcome = await props.submit(action);
  if (!outcome.ok) code.value = outcome.code;
  return outcome;
}

/** Saves what is on screen; `undefined` when the API refused. */
async function store(): Promise<string | undefined> {
  const body = draftRequest(form.value, zone);
  const sent = JSON.stringify(form.value);
  const current = id.value;
  const outcome = current === undefined ? await send({ kind: 'create', body }) : await send({ kind: 'draft', id: current, body: { expectedVersion: version.value, ...body } });
  if (!outcome.ok) return undefined;
  saved.value = sent;
  savedAt.value = formatDateTime(new Date(props.now).toISOString(), 'es', zone).slice(-5);
  if (current === undefined) createdId.value = outcome.id;
  version.value = outcome.version ?? version.value;
  services.keep();
  return current ?? outcome.id;
}

async function save(): Promise<void> {
  if (busy.value || !passes('SAVE')) return;
  busy.value = true;
  const stored = await store();
  settle();
  if (stored !== undefined) emit('saved', stored);
}

/** What the publish dialog speaks of, which is what it publishes, whatever is read meanwhile. */
const reviewed = shallowRef<Bulletin>();
async function review(): Promise<void> {
  if (busy.value || !passes('PUBLISH')) return;
  busy.value = true;
  const stored = await store();
  const [mine, read] = [version.value, props.bulletin];
  // The dialog speaks of the answer of the API: without the version just saved read back, it says nothing, and one that came after it is to be seen here first.
  if (stored !== undefined && read?.version !== mine) code.value = (read?.version ?? 0) < mine ? 'UNKNOWN' : 'CONCURRENT_MODIFICATION';
  settle();
  if (stored !== undefined && read?.version === mine) reviewed.value = read;
}

/** «Seguir editando»: a new one is now a saved draft with its own address. */
function closeReview(): void {
  reviewed.value = undefined;
  if (createdId.value !== undefined) emit('saved', createdId.value);
}

async function publish(): Promise<void> {
  const current = reviewed.value;
  if (busy.value || current === undefined) return;
  busy.value = true;
  const outcome = await send({ kind: 'publish', id: current.id, body: { expectedVersion: current.version } });
  reviewed.value = undefined;
  // Published, it stays busy: the page goes on to the bulletin, and there is no draft here to speak of.
  if (outcome.ok) emit('published', current.id);
  else settle();
}

/** The question to discard it, open while it is asked: the version that was on screen then, how many alerts it had, and why the API refused the last time. */
const discarding = shallowRef<{ readonly version: number; readonly known: number; readonly refusal?: string }>();
const askToDiscard = (asked: number, refusal?: string): void => {
  discarding.value = { version: asked, known: alerts.value?.total ?? 0, ...(refusal === undefined ? {} : { refusal }) };
};
async function discard(): Promise<void> {
  const [asked, current] = [discarding.value, id.value];
  if (busy.value || asked === undefined || current === undefined) return;
  busy.value = true;
  const outcome = await props.submit({ kind: 'discard', id: current, body: { expectedVersion: asked.version } });
  if (outcome.ok) {
    services.keep();
    saved.value = JSON.stringify(form.value);
    discarding.value = undefined;
    return emit('discarded');
  }
  // Closed before the answer came, it is the page that says it.
  if (discarding.value === undefined) code.value = outcome.code;
  settle();
  if (ended.value !== undefined) discarding.value = undefined;
  if (discarding.value === undefined) return;
  // Only the refusal that says that it changed moves the question to the draft as it is now: after any other, whoever asked has seen nothing new.
  if (outcome.code === 'CONCURRENT_MODIFICATION') askToDiscard(props.bulletin?.version ?? asked.version, outcome.code);
  else discarding.value = { ...asked, refusal: outcome.code };
}

const stageOptions = computed(() => STAGES.INCIDENT.filter((stage) => stage !== 'RESOLVED').map((stage) => ({ value: stage, label: t(`shirase.bulletins.stage.${stage}`) })));
const setStage = (stage: string): void => {
  form.value.stage = stage as DraftForm['stage'];
};
const refusal = computed(() => ended.value ?? code.value);
const message = computed(() => {
  if (problems.value.incomplete && ended.value === undefined) return t('shirase.bulletins.editor.incomplete');
  if (refusal.value === 'JOINED') return t('shirase.bulletins.editor.joined');
  if (refusal.value === 'CONCURRENT_MODIFICATION') return t(`shirase.bulletins.editor.${prepared.value ? 'conflictAlert' : 'conflict'}`);
  return refusal.value === undefined ? undefined : t(problemMessageKey(refusal.value, (key) => te(key)));
});

function takeTheirs(): void {
  if (props.bulletin === undefined) return;
  services.forget();
  take(props.bulletin);
}

const ids = computed(() => form.value.components.map((component) => component.componentId));
/** It names no component, and no service waits for its own: adding one is all there is to do. */
const nothingFails = computed(() => ids.value.length === 0 && unknown.value.length === 0);
const seeing = computed(() => previewWidgets(props.catalog, ids.value).filter((widget) => widget.componentIds.length > 0));
const who = computed(() => {
  if (ids.value.length === 0) return t('shirase.bulletins.editor.pickFirst');
  const [first, ...others] = seeing.value;
  const onPage = onStatusPage(props.catalog, form.value);
  if (first === undefined) return t(`shirase.bulletins.editor.${onPage ? 'onlyPage' : 'nobody'}`);
  const words = others.length > 0 ? 'manyWidgets' : 'onlyWidget';
  const widgets = t(`shirase.bulletins.editor.${onPage ? 'withPage.' : ''}${words}`, { widget: t('shirase.components.widget', { name: first.name }), count: others.length + 1 });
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
        v-if="savedAt && !brief"
        class="cfg-muted editor__saved"
        role="status"
        data-part="saved-at"
      >{{ t('shirase.bulletins.editor.savedAt', { time: savedAt }) }}</span>
      <UiButton
        v-if="!brief"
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
        v-if="ended || refusal === 'CONCURRENT_MODIFICATION'"
        #actions
      >
        <UiButton
          v-if="ended"
          variant="secondary"
          data-part="see-it"
          @click="$emit('show')"
        >
          {{ t(`shirase.bulletins.editor.${WAYS[ended]}`) }}
        </UiButton>
        <UiButton
          v-else
          variant="secondary"
          data-part="take-theirs"
          @click="takeTheirs"
        >
          {{ t(`shirase.bulletins.editor.${prepared ? 'takeNew' : 'takeTheirs'}`) }}
        </UiButton>
      </template>
    </UiNotice>
    <UiNotice
      v-else-if="renewed"
      tone="info"
      data-part="renewed"
    >
      {{ t('shirase.bulletins.editor.renewed') }}
    </UiNotice>

    <DraftAlerts
      v-if="brief && alerts"
      :alerts="alerts"
      :now="now"
      :way="false"
    />
    <div class="editor__columns">
      <div :class="brief ? 'editor__cards' : 'cfg-card editor__sheet'">
        <ChoiceField
          v-if="!prepared"
          row
          :legend="t('shirase.bulletins.editor.kind.question')"
          :options="kinds"
          :model-value="form.kind"
          :error="problems.kind ? t('shirase.bulletins.editor.kind.alerted') : undefined"
          @update:model-value="setKind"
        />
        <EditorBlock
          ref="componentsBlock"
          :number="1"
          :title="t(`shirase.bulletins.editor.what.${form.kind}`)"
          :look="brief ? 'BARE' : 'NUMBERED'"
        >
          <template v-if="unknown.length > 0">
            <UnknownServices
              :class="{ 'cfg-card': brief }"
              :services="unknown"
              :options="options"
              :chosen-of="services.chosenOf"
              :is-ticked="services.isTicked"
              :remembers="publishes && remember !== undefined"
              :now="now"
              @choose="services.choose"
              @tick="services.tick"
            />
            <h3
              v-if="!brief || ids.length > 0"
              class="editor__sub"
            >
              {{ t('shirase.bulletins.editor.components') }}
            </h3>
          </template>
          <ComponentPicker
            v-if="!brief || ids.length > 0 || nothingFails"
            :model-value="form.components"
            :catalog="catalog"
            :named="bulletin?.components"
            :planned="form.kind === 'MAINTENANCE'"
            :brought-by="services.broughtBy"
            :asked="problems.impacts"
            :card="brief"
            :adds="!brief || nothingFails"
            @update:model-value="setComponents"
          />
          <SuggestedComponents
            :suggestions="suggestions"
            :catalog="catalog"
            :now="now"
            :ignore="ignoreSuggested"
            @add="(componentId) => addComponent({ componentId, impact: null })"
          />
          <UiNotice
            v-if="spansGroups(catalog, ids)"
            tone="warning"
            data-part="systems"
          >
            {{ t('shirase.bulletins.editor.systems') }}
          </UiNotice>
          <DraftAlerts
            v-if="alerts && !brief"
            :alerts="alerts"
            :now="now"
          />
        </EditorBlock>
        <EditorBlock
          :number="2"
          :title="t(`shirase.bulletins.editor.${brief ? 'brief.reads' : 'say'}`)"
          :look="brief ? 'CARD' : 'NUMBERED'"
        >
          <template
            v-if="reading"
            #actions
          >
            <UiButton
              variant="quiet"
              data-part="change-words"
              :aria-label="t('shirase.bulletins.editor.brief.changeOf')"
              @click="write"
            >
              {{ t('shirase.bulletins.editor.brief.change') }}
            </UiButton>
          </template>
          <div
            v-if="reading"
            data-part="words"
          >
            <p class="cfg-strong">
              {{ form.title }}
            </p>
            <p class="editor__text">
              {{ form.text }}
            </p>
            <p
              v-if="form.title === ''"
              class="cfg-muted"
            >
              {{ t('shirase.bulletins.editor.brief.byItself') }}
            </p>
          </div>
          <template v-else>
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
          </template>
        </EditorBlock>
        <EditorBlock
          v-model:open="more"
          :number="3"
          :title="t(`shirase.bulletins.editor.${brief ? 'brief.more' : `since.${form.kind}`}`)"
          :look="brief ? 'FOLDED' : 'NUMBERED'"
        >
          <AddComponent
            v-if="brief && !nothingFails"
            :catalog="catalog"
            :chosen="form.components"
            @add="addComponent"
          />
          <WindowField
            v-if="form.kind === 'MAINTENANCE'"
            v-model="form.window"
            :problems="problems.window"
            :now="now"
            :reminds="publishes ? agentName : t('shirase.bulletins.editor.window.whoPublishes')"
          />
          <div
            v-else
            class="editor__since"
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
          <DraftAlerts
            v-if="alerts && brief"
            :alerts="alerts"
            :now="now"
            :line="false"
          />
        </EditorBlock>
        <p
          v-if="bulletin"
          class="editor__discard"
        >
          <UiButton
            v-if="brief && publishes"
            variant="quiet"
            data-part="save"
            :busy="busy"
            @click="save"
          >
            {{ t('shirase.bulletins.editor.save') }}
          </UiButton>
          <UiButton
            variant="quiet"
            data-part="discard"
            @click="askToDiscard(version)"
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
      <p
        v-if="savedAt && brief"
        class="cfg-muted editor__saved"
        role="status"
        data-part="saved-at"
      >
        {{ t('shirase.bulletins.editor.savedAt', { time: savedAt }) }}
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
        <UiButton
          v-else-if="brief"
          data-part="save"
          :busy="busy"
          @click="save"
        >
          {{ t('shirase.bulletins.editor.save') }}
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
      :open="reviewed !== undefined"
      :bulletin="reviewed"
      :busy="busy"
      :now="now"
      @publish="publish"
      @close="closeReview"
    />
    <DiscardDialog
      :open="discarding !== undefined"
      :alerts="alerts"
      :known="discarding?.known ?? 0"
      :busy="busy"
      :refusal="discarding?.refusal"
      @discard="discard"
      @close="discarding = undefined"
    />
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

.editor__cards {
  display: grid;
  gap: var(--space-3);
}

.editor__sub {
  font-size: var(--text-sm);
}

.editor__text {
  white-space: pre-line;
  overflow-wrap: anywhere;
}

.editor__since {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(10rem, 1fr));
  align-items: start;
  gap: var(--space-3);
}

.editor__discard {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
}

.editor__cards .editor__discard {
  justify-content: center;
}

.editor__preview {
  position: sticky;
  top: var(--space-4);
}

.editor__foot {
  display: none;
}

/* In a column a select keeps the width of its words: here it stands beside two inputs, and is their size and at their height. */
.editor__since :deep(.field__control) {
  align-self: stretch;
  min-height: var(--tap);
}

.editor__since :deep(.field > .field__label) {
  min-height: 1.5rem;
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

</style>
