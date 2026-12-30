<script setup lang="ts" generic="Form extends WayForm, Item extends Way">
import { computed, nextTick, ref, shallowRef, useId, useTemplateRef, watch } from 'vue';
import type { ShallowRef } from 'vue';
import type { ArticleLanguage, CompleterList as Completers } from '@tasuke/sdk';
import { ARTICLE_STATE_MARK } from '../../utils/articles';
import type { FormRefusal } from '../../utils/articles';
import { formatDateTime } from '../../utils/format';
import { problemCode, problemMessageKey } from '../../utils/problem';
import { characterCount } from '../../utils/product-config';
import { pushToast } from '../../utils/toasts';
import { MAX_COURSE_AUDIENCE } from '../../utils/courses';
import { MAX_WAY_DESCRIPTION, MAX_WAY_TITLE } from '../../utils/ways';
import type { Way, WayActions, WayChange, WayForm } from '../../utils/ways';
import type { WayKind, WaySays } from './way-kind';
import ConfigDialog from '../config/ConfigDialog.vue';
import UiButton from '../ui/UiButton.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import CompleterList from './CompleterList.vue';
import EditorFrame from './EditorFrame.vue';
import LanguageTabs from './LanguageTabs.vue';
import SheetField from './SheetField.vue';

/**
 * ADR-0170 §5, §9, ADR-0177 §3: the editor of a course or of a path of courses, for whoever publishes in its product. A draft needs only a title; once it is published, what is saved is what
 * the customers see, at once, so it stays whole.
 *
 * Every change names the version the agent read, so nobody writes over somebody else's: when it moved on, what was changed here stays and the agent chooses between it and what is
 * saved. The editor holds it from the moment it opens (`item` is read once) and tells its page what it became (`changed`), and when it names something the page does not have
 * (`outdated`). `current` tells whoever draws a step of it which one is saved.
 *
 * Its title and its description are said once in each language (ADR-0172 §5), and so is who it is for in what says it (`words.audience`, ADR-0178 §2).
 *
 * It is built as it is walked (slot `way`), with beside it how the customer sees it (slot `preview`). `context`: the name of its product, when that is not the one in use. What differs
 * between the two is in `kind`.
 */
const props = defineProps<{
  kind: WayKind<Form, Item>;
  item?: Item | undefined;
  productId: string;
  contacts?: boolean;
  context?: string;
  actions: WayActions<Form, Item, string>;
}>();
const emit = defineEmits<{ created: [id: string]; changed: [item: Item]; dirty: [dirty: boolean]; outdated: []; current: [item: Item | undefined] }>();
// Said here rather than inferred from the template, which would be inferring from itself.
defineSlots<{
  way(props: { form: Form; patch: (next: Partial<Form>) => void; language: ArticleLanguage; checked: boolean; error: string | undefined; errorOf: (field: string) => string | undefined; archived: boolean; save: () => Promise<void> }): unknown;
  saved(props: { item: Item }): unknown;
  preview(props: { form: Form; words: WaySays; language: ArticleLanguage }): unknown;
}>();
const { t, te, n, locale } = useI18n();
const root = useTemplateRef<HTMLElement>('root');
const { one, many, api: route, listField } = props.kind;

// A `shallowRef` of a type parameter is a conditional type the template cannot unwrap: each says what it is.
const current: ShallowRef<Item | undefined> = shallowRef(props.item);
watch(current, (value) => emit('current', value));
/** The version the next change names: the one of what is on screen. */
let version = props.item?.version ?? 0;
const form: ShallowRef<Form> = shallowRef(props.item === undefined ? props.kind.empty() : props.kind.formOf(props.item));
const saved: ShallowRef<Form> = shallowRef(props.kind.formOf(form.value));
const patch = (next: Partial<Form>): void => void (form.value = { ...form.value, ...next });
const dirty = computed(() => !props.kind.same(form.value, saved.value));
watch(dirty, (value) => emit('dirty', value), { immediate: true });
const status = computed(() => current.value?.status ?? 'DRAFT');
const archived = computed(() => status.value === 'ARCHIVED');
const live = computed(() => status.value === 'PUBLISHED');

/** The language that is being written. */
const language = ref<ArticleLanguage>(form.value.language);
const other = computed<ArticleLanguage>(() => (form.value.language === 'es' ? 'en' : 'es'));
const translating = computed(() => language.value !== form.value.language);
const words = computed(() => props.kind.wordsIn(form.value, language.value));
const write = (written: Partial<WaySays>): void => void (form.value = props.kind.withWords(form.value, language.value, written));
const originalAudience = computed(() => props.kind.wordsIn(form.value, form.value.language).audience?.trim() ?? '');
const languageNames = computed(() => ({ language: t(`dojo.languages.name.${other.value}`), original: t(`dojo.languages.name.${form.value.language}`) }));
const translation = computed(() => props.kind.translationState(form.value, other.value));
const languageMarks = computed(() => (translation.value === 'whole' ? undefined : { [other.value]: { text: t(`dojo.languages.${translation.value}`) } }));

type Refusal = FormRefusal<string>;
const localErrors = shallowRef<Partial<Record<string, 'REQUIRED' | 'TOO_LONG'>>>({});
const refusal = ref<Refusal>();
const conflict: ShallowRef<Item | undefined> = shallowRef();
const movedOn = ref(false);
const settled = ref(false);
const busy = ref<'save' | WayChange>();
function forget(): void {
  localErrors.value = {};
  refusal.value = undefined;
  conflict.value = undefined;
  movedOn.value = false;
}
/** Shows it as the API has it, in place of what was on screen, or beside what the agent went on changing. */
function adopt(item: Item, changing = false): void {
  forget();
  current.value = item;
  version = item.version;
  if (!changing) form.value = props.kind.formOf(item);
  saved.value = props.kind.formOf(item);
  emit('changed', item);
  if (props.kind.stale(item)) emit('outdated');
}

/** Says what is wrong with the form and takes the agent to the first of it. */
function checks(seen: boolean): boolean {
  forget();
  form.value = props.kind.inItsLanguage(form.value);
  const errors = props.kind.errors(form.value, seen);
  localErrors.value = errors;
  if (Object.keys(errors).length === 0) return true;
  if ([errors.title, errors.description, errors.audience, errors.sections].some((error) => error !== undefined)) language.value = form.value.language;
  else if (errors.translations !== undefined) language.value = other.value;
  void nextTick(() => root.value?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]')?.focus());
  return false;
}
const said = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
function reasonOf(field: string, reason: string | undefined, code: string): string {
  if (field === 'translations') return t(props.kind.invalidTranslation(form.value), languageNames.value);
  const { key, max } = props.kind.reason(field, reason ?? '');
  return te(key) ? t(key, { max: n(max) }) : said(code);
}
const refused = (outcome: Refusal): string => (outcome.field === undefined ? said(outcome.code) : reasonOf(outcome.field, outcome.reason, outcome.code));
/** Of what it says in the language on screen: what is wrong with a translation is only that it is too long. */
function wordsError(field: keyof WaySays): string | undefined {
  if (!translating.value) return fieldError(field);
  const max = { title: MAX_WAY_TITLE, description: MAX_WAY_DESCRIPTION, audience: MAX_COURSE_AUDIENCE }[field];
  return localErrors.value.translations !== undefined && characterCount((words.value[field] ?? '').trim()) > max ? t('dojo.article.reasons.TOO_LONG') : undefined;
}
function fieldError(field: string): string | undefined {
  const reason = localErrors.value[field];
  if (reason !== undefined) return reasonOf(field, reason, props.kind.invalid);
  return refusal.value?.field === field ? refused(refusal.value) : undefined;
}
/** What is said over the list of the way: of it, or what the API refused of the sections; a title checked here says it by itself. */
const listError = computed(() => fieldError(listField) ?? (refusal.value?.field === 'sections' ? refused(refusal.value) : undefined));
const formError = computed(() => {
  if (Object.keys(localErrors.value).length > 0) return t('dojo.article.fixErrors');
  return refusal.value === undefined || (refusal.value.field !== undefined && refusal.value.field !== 'translations') ? undefined : refused(refusal.value);
});

/** The API refused a change. When it moved on, what is saved is read: beside what the agent changed, or in its place when they had changed nothing. */
async function answer(outcome: Refusal): Promise<void> {
  const id = current.value?.id;
  if (outcome.code !== 'CONCURRENT_MODIFICATION' || id === undefined) {
    refusal.value = outcome;
    // Something of its list was archived or is of another product by now: the page reads them again, so the agent can tell which.
    if (outcome.field === listField) emit('outdated');
    return;
  }
  try {
    const latest = await props.actions.read(id);
    if (dirty.value) {
      conflict.value = latest;
      return;
    }
    adopt(latest);
    movedOn.value = true;
  } catch (error) {
    refusal.value = { code: problemCode(error) };
  }
}

/** Saves what is on screen; answers the id it is saved in, or nothing when it was not saved. */
async function send(): Promise<string | undefined> {
  const sent = props.kind.formOf(form.value);
  const item = current.value;
  const outcome = item === undefined ? await props.actions.create(props.productId, sent) : { ...(await props.actions.save(item.id, version, sent)), id: item.id };
  if (!outcome.ok) {
    await answer(outcome);
    return undefined;
  }
  version = outcome.version;
  saved.value = sent;
  if (item !== undefined) {
    settled.value = true;
    current.value = { ...item, ...sent, version };
    void readFacts(item.id);
  }
  return outcome.id;
}
/** Who edited it last, and when, after a save. A later version is left for the next change to find: what is on screen was not written over it. */
async function readFacts(id: string): Promise<void> {
  try {
    const read = await props.actions.read(id);
    if (read.version !== version) return;
    current.value = read;
    emit('changed', read);
  } catch {
    // It is saved: only the line that says when is left as it was.
  }
}
async function doing(what: 'save' | WayChange, work: () => Promise<void>): Promise<void> {
  if (busy.value !== undefined) return;
  busy.value = what;
  try {
    await work();
  } finally {
    busy.value = undefined;
    showMoved();
  }
}
/** Why nothing was changed is said at the top of the page: the agent is taken to it, once no question is in the way. */
function showMoved(): void {
  if (conflict.value === undefined && !movedOn.value) return;
  void nextTick(() => root.value?.querySelector<HTMLElement>(`[data-part="${one}-conflict"], [data-part="${one}-moved-on"]`)?.focus());
}
/** The page of the new one takes over, once it knows there is nothing left to save: it asks before a navigation loses anything. */
async function created(id: string): Promise<void> {
  await nextTick();
  emit('created', id);
}
const save = (): Promise<void> =>
  doing('save', async () => {
    if (!checks(live.value)) return;
    const isNew = current.value === undefined;
    const id = await send();
    if (id !== undefined && isNew) await created(id);
  });

/** Changes the state of the saved one. */
async function change(id: string, what: WayChange): Promise<boolean> {
  const outcome = await props.actions.change(id, what, version);
  if (!outcome.ok) {
    await answer(outcome);
    return false;
  }
  version = outcome.version;
  pushToast({ kind: 'success', message: t(`dojo.${one}.done.${what}`) });
  return true;
}
async function show(id: string, changing = (): boolean => false): Promise<void> {
  try {
    const read = await props.actions.read(id);
    adopt(read, changing());
  } catch (error) {
    refusal.value = { code: problemCode(error) };
  }
}
const publish = (): Promise<void> =>
  doing('publish', async () => {
    if (!checks(true)) return;
    const isNew = current.value === undefined;
    const id = isNew || dirty.value ? await send() : current.value?.id;
    if (id === undefined) return;
    const published = await change(id, 'publish');
    if (isNew) {
      if (!published && refusal.value !== undefined) pushToast({ kind: 'error', message: refused(refusal.value) });
      await created(id);
    } else if (published) await show(id, () => dirty.value);
  });

const archiving = ref(false);
const apply = (what: 'archive' | 'restore'): Promise<void> =>
  doing(what, async () => {
    const id = current.value?.id;
    if (id === undefined) return;
    forget();
    const changed = await change(id, what);
    archiving.value = false;
    if (changed) await show(id);
  });

function useSaved(): void {
  if (conflict.value !== undefined) adopt(conflict.value);
}
async function keepMine(): Promise<void> {
  const latest = conflict.value;
  if (latest === undefined) return;
  current.value = latest;
  version = latest.version;
  await save();
}
const formId = useId();
/** How many completed it, for the bar: read once, when the editor opens a saved one. A read that fails only leaves it unsaid. */
const api = useApi();
const completions = ref<number>();
async function countCompletions(id: string): Promise<void> {
  try {
    completions.value = (await api<Completers>(`/api/knowledge/${route}/${encodeURIComponent(id)}/completions?limit=1`)).total;
  } catch {
    completions.value = undefined;
  }
}
if (props.item !== undefined) void countCompletions(props.item.id);
const finishers = computed(() => {
  const count = completions.value;
  if (count === undefined) return undefined;
  if (count > 0) return t(`dojo.${many}.finishers`, { count: n(count) }, count);
  return status.value === 'DRAFT' ? undefined : t(`dojo.${many}.nobody`);
});

/** What is still to be written in the other language. */
const left = computed(() => (translation.value === 'whole' ? 'whole' : props.kind.translationLeft(form.value, language.value)));

const saysIn = (item: Item, of: ArticleLanguage): WaySays => props.kind.wordsIn(props.kind.formOf(item), of);
function editedLast({ updatedAt, updatedBy }: Way): string {
  const date = formatDateTime(updatedAt, locale.value);
  return updatedBy === null ? t('dojo.article.editedOn', { date }) : t('dojo.article.editedAt', { date, name: updatedBy.displayName });
}

const NOTES = { DRAFT: `dojo.${one}.draftNote`, PUBLISHED: `dojo.${one}.publishedNote`, ARCHIVED: `dojo.${one}.archivedNote` } as const;
const saveState = computed(() => {
  if (dirty.value) return t('dojo.article.unsaved');
  if (!settled.value) return '';
  return live.value ? t(`dojo.${one}.savedLive`) : t('dojo.article.saved');
});
</script>

<template>
  <div
    ref="root"
    class="way"
    :data-part="`${one}-editor`"
  >
    <EditorFrame>
      <template #lead>
        <NuxtLink
          class="way__back"
          data-part="back"
          :to="`/dojo/${many}`"
        >
          {{ t(`dojo.${many}.title`) }}
        </NuxtLink>
        <span
          v-if="context"
          class="way__fact"
          data-part="context"
        >{{ context }}</span>
        <UiStateTag
          :state="ARTICLE_STATE_MARK[status]"
          :label="t(`dojo.${many}.status.${status}`)"
          :data-part="`${one}-status`"
        />
        <span
          v-if="finishers"
          class="way__fact"
          :data-part="`${one}-finishers`"
        >{{ finishers }}</span>
      </template>
      <template #status>
        <span
          role="status"
          :data-part="`${one}-save-state`"
        >{{ saveState }}</span>
      </template>
      <template #actions>
        <UiButton
          v-if="archived"
          :busy="busy === 'restore'"
          :data-part="`${one}-restore`"
          @click="apply('restore')"
        >
          {{ t(`dojo.${one}.restore`) }}
        </UiButton>
        <template v-else>
          <UiButton
            v-if="current"
            variant="quiet"
            :data-part="`${one}-archive`"
            @click="archiving = true"
          >
            {{ t(`dojo.${one}.archive`) }}
          </UiButton>
          <UiButton
            type="submit"
            :form="formId"
            :variant="live ? 'action' : 'secondary'"
            :busy="busy === 'save'"
            :disabled="busy !== undefined && busy !== 'save'"
            :data-part="`${one}-save`"
          >
            {{ live ? t(`dojo.${one}.save`) : t(`dojo.${one}.saveDraft`) }}
          </UiButton>
          <UiButton
            v-if="!live"
            :busy="busy === 'publish'"
            :disabled="busy !== undefined && busy !== 'publish'"
            :data-part="`${one}-publish`"
            @click="publish"
          >
            {{ t(`dojo.${one}.publish`) }}
          </UiButton>
        </template>
      </template>
      <template #alert>
        <UiNotice
          v-if="formError"
          tone="error"
          compact
          :data-part="`${one}-error`"
        >
          {{ formError }}
        </UiNotice>
      </template>

      <UiNotice
        v-if="movedOn"
        tone="warning"
        tabindex="-1"
        :data-part="`${one}-moved-on`"
      >
        {{ t(`dojo.${one}.conflict.updated`) }}
      </UiNotice>
      <UiNotice
        v-if="conflict"
        tone="warning"
        :title="t(`dojo.${one}.conflict.title`)"
        tabindex="-1"
        :data-part="`${one}-conflict`"
      >
        <p>{{ t(`dojo.${one}.conflict.text`) }} {{ editedLast(conflict) }}.</p>
        <p v-if="conflict.status === 'ARCHIVED'">
          {{ t(`dojo.${one}.conflict.archived`) }}
        </p>
        <details>
          <summary>{{ t(`dojo.${one}.conflict.see`) }}</summary>
          <div class="way__saved">
            <p class="cfg-strong">
              {{ conflict.title }}
            </p>
            <p v-if="conflict.description">
              {{ conflict.description }}
            </p>
            <p v-if="saysIn(conflict, conflict.language).audience">
              {{ saysIn(conflict, conflict.language).audience }}
            </p>
            <p
              v-for="said in conflict.translations"
              :key="said.language"
              :lang="said.language"
            >
              {{ [said.title, said.description, saysIn(conflict, said.language).audience ?? ''].filter((one) => one !== '').join(' · ') }}
            </p>
            <slot
              name="saved"
              :item="conflict"
            />
            <p v-if="conflict.certificate">
              {{ t(`dojo.${one}.conflict.certificate`) }}
            </p>
          </div>
        </details>
        <template #actions>
          <UiButton
            v-if="conflict.status !== 'ARCHIVED'"
            variant="secondary"
            :data-part="`${one}-keep-mine`"
            @click="keepMine"
          >
            {{ t(`dojo.${one}.conflict.keepMine`) }}
          </UiButton>
          <UiButton
            variant="quiet"
            :data-part="`${one}-use-saved`"
            @click="useSaved"
          >
            {{ t(`dojo.${one}.conflict.useSaved`) }}
          </UiButton>
        </template>
      </UiNotice>

      <component
        :is="archived ? 'div' : 'form'"
        :id="formId"
        class="way__written"
        novalidate
        @submit.prevent="save"
      >
        <LanguageTabs
          v-if="!archived || form.translations.length > 0 || props.kind.otherTranslated(form)"
          v-model="language"
          :original="form.language"
          :marks="languageMarks"
        />
        <div
          v-if="archived"
          class="way__heading"
          :lang="language"
        >
          <h1>{{ words.title || saved.title }}</h1>
          <p
            v-if="words.description"
            class="way__subtitle"
          >
            {{ words.description }}
          </p>
          <p
            v-if="words.audience"
            :data-part="`${one}-audience`"
          >
            {{ words.audience }}
          </p>
        </div>
        <div
          v-else
          class="way__heading"
        >
          <!-- The title is written where it is read; the heading of the page says the saved one. -->
          <h1 class="sr-only">
            {{ saved.title || t(`dojo.${many}.add`) }}
          </h1>
          <SheetField
            :model-value="words.title"
            kind="title"
            :lang="language"
            :label="t(`dojo.${one}.title`)"
            :error="wordsError('title')"
            :maxlength="MAX_WAY_TITLE"
            :placeholder="t(`dojo.${one}.titlePlaceholder`)"
            :required="!translating"
            :data-part="`${one}-title`"
            @update:model-value="write({ title: $event })"
            @keydown.enter.prevent="save"
          />
          <p
            v-if="translating && form.title.trim()"
            class="way__original"
            :data-part="`${one}-original`"
          >
            {{ t(`dojo.${one}.translation.said`, { ...languageNames, text: form.title }) }}
          </p>
          <SheetField
            :model-value="words.description"
            kind="description"
            :lang="language"
            :label="t(`dojo.${one}.description`)"
            :error="wordsError('description')"
            :maxlength="MAX_WAY_DESCRIPTION"
            :placeholder="t(`dojo.${one}.descriptionHint`)"
            :data-part="`${one}-description`"
            @update:model-value="write({ description: $event })"
          />
          <p
            v-if="translating && form.description.trim()"
            class="way__original"
            :data-part="`${one}-original-description`"
          >
            {{ t(`dojo.${one}.translation.said`, { ...languageNames, text: form.description }) }}
          </p>
          <template v-if="words.audience !== undefined">
            <SheetField
              :model-value="words.audience"
              kind="audience"
              :lang="language"
              :label="t(`dojo.${one}.audience`)"
              :error="wordsError('audience')"
              :maxlength="MAX_COURSE_AUDIENCE"
              :placeholder="t(`dojo.${one}.audienceHint`)"
              :data-part="`${one}-audience`"
              @update:model-value="write({ audience: $event })"
              @keydown.enter.prevent="save"
            />
            <p
              v-if="translating && originalAudience"
              class="way__original"
              :data-part="`${one}-original-audience`"
            >
              {{ t(`dojo.${one}.translation.said`, { ...languageNames, text: originalAudience }) }}
            </p>
          </template>
          <UiNotice
            v-if="translating"
            tone="fact"
            :data-part="`${one}-translation-note`"
          >
            {{ t(`dojo.${one}.translation.${left}`, languageNames) }} {{ t(`dojo.${one}.translation.shared`) }}
          </UiNotice>
        </div>
        <div class="way__steps">
          <slot
            name="way"
            :form="form"
            :patch="patch"
            :language="language"
            :checked="Object.keys(localErrors).length > 0"
            :error="listError"
            :error-of="fieldError"
            :archived="archived"
            :save="save"
          />
        </div>
      </component>

      <template #side>
        <slot
          name="preview"
          :form="form"
          :words="words"
          :language="language"
        />
        <section
          class="way__facts"
          :aria-label="t(`dojo.${one}.details`)"
          :data-part="`${one}-facts`"
        >
          <p :data-part="`${one}-note`">
            {{ t(NOTES[status]) }}
          </p>
          <p
            v-if="current"
            class="cfg-muted"
          >
            {{ editedLast(current) }}
          </p>
        </section>
        <CompleterList
          v-if="current && status !== 'DRAFT'"
          :id="current.id"
          :kind="one"
          :contacts="contacts"
        />
      </template>
    </EditorFrame>

    <ConfigDialog
      :open="archiving"
      :title="t(`dojo.${one}.archiveDialog.title`, { title: saved.title })"
      :submit-label="t(`dojo.${one}.archive`)"
      :busy="busy === 'archive'"
      @submit="apply('archive')"
      @close="archiving = false"
    >
      <p :data-part="`${one}-archive-text`">
        <template v-if="live">
          {{ t(`dojo.${one}.archiveDialog.published`) }}
        </template>
        {{ t(`dojo.${one}.archiveDialog.text`) }}
        <template v-if="dirty">
          {{ t('dojo.article.losesUnsaved') }}
        </template>
      </p>
    </ConfigDialog>
  </div>
</template>

<style scoped>
.way,
.way__written,
.way__heading,
.way__steps {
  min-width: 0;
}

.way__written {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-5);
}

.way__back {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.way__fact {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.way__heading {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-1);
  overflow-wrap: anywhere;
}

.way__heading h1,
.way__heading p {
  margin: 0;
}

.way__heading h1 {
  font-family: var(--font-title);
  font-size: var(--text-xl);
  font-weight: 800;
  line-height: var(--leading-tight);
}

.way__subtitle {
  font-size: var(--text-md);
  color: var(--color-ink-muted);
}

.way__original {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.way__facts,
.way__saved {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.way__saved {
  max-height: 24rem;
  padding-block: var(--space-2);
  overflow-y: auto;
}

.way__facts p,
.way__saved p,
.way__saved ol {
  margin: 0;
  overflow-wrap: anywhere;
}

.way__facts p {
  font-size: var(--text-sm);
}

.way summary {
  padding-block: var(--space-3);
  font-weight: 600;
  cursor: pointer;
}
</style>
