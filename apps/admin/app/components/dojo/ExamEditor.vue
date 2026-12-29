<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useId, useTemplateRef, watch } from 'vue';
import type { ArticleLanguage, Exam, ExamQuestion as SavedQuestion } from '@tasuke/sdk';
import { answersNeeded, examContent, examFaults, examForm, examTranslationState, isFaultless, isOftenMissed, newQuestion, partRefused, reworded, sameExam, translationState, withoutConfirmed } from '../../utils/exams';
import type { ExamActions, ExamFaults, ExamForm, ExamRefusal, QuestionForm } from '../../utils/exams';
import { formatDateTime } from '../../utils/format';
import { movedIds } from '../../utils/moved-ids';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiIcon from '../ui/UiIcon.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import EditorBar from './EditorBar.vue';
import ExamIndex from './ExamIndex.vue';
import ExamPreview from './ExamPreview.vue';
import ExamQuestion from './ExamQuestion.vue';
import ExamQuestionTranslation from './ExamQuestionTranslation.vue';
import ExamResults from './ExamResults.vue';
import ExamRules from './ExamRules.vue';
import LanguageTabs from './LanguageTabs.vue';

/**
 * ADR-0170 §6, §9: the exam of an article or of a course, for whoever publishes in its product. While the customers are not asked for it, it may be saved half written; once they are, what
 * is saved is what they get, at once, so it stays whole. It says how people do, never who answered what.
 *
 * Every change names the version the agent read, so nobody writes over somebody else's: when the exam moved on, what was changed here stays and the agent chooses between it and what is saved.
 * The editor holds the exam from the moment it opens (`exam` is read once) and tells its page what it became (`changed`).
 *
 * One thing is open at a time, the rules or a question, beside the index of them all and what the customer sees of it. Where the page is too narrow for that they are steps: the index, then what
 * was chosen in its place. `context`: the name of its product, when that is not the one in use.
 *
 * Its questions say their words once in each language (ADR-0172 §6): in another than the original only the words are written, and the customers get it once all of them are.
 */
const props = defineProps<{ exam: Exam; academyName: string | null; contacts?: boolean; context?: string; actions: ExamActions }>();
const emit = defineEmits<{ changed: [exam: Exam]; dirty: [dirty: boolean] }>();
const { t, te, n, locale } = useI18n();
const root = useTemplateRef<HTMLElement>('root');
const formId = useId();
const subject = props.exam.kind === 'COURSE' ? 'course' : 'article';

const current = shallowRef(props.exam);
/** The version the next change names: the one of what is on screen. */
let version = props.exam.version;
const form = ref<ExamForm>(examForm(props.exam));
const saved = ref<ExamForm>(examForm(props.exam));
const dirty = computed(() => !sameExam(form.value, saved.value));
watch(dirty, (value) => emit('dirty', value), { immediate: true });

/** The language that is being written. */
const language = ref<ArticleLanguage>(props.exam.language);
const original = computed(() => current.value.language);
const other = computed<ArticleLanguage>(() => (original.value === 'es' ? 'en' : 'es'));
const translating = computed(() => (language.value === original.value ? undefined : language.value));
const translation = computed(() => examTranslationState(form.value.questions, other.value, current.value.questions));
const languageMarks = computed(() => (translation.value === undefined || translation.value === 'whole' ? undefined : { [other.value]: { text: t(`dojo.languages.${translation.value}`), warns: translation.value === 'outdated' } }));
/** What the customers who read in that language get, as it is written now. */
const translationNote = computed(() => {
  const names = { language: t(`dojo.languages.name.${other.value}`), original: t(`dojo.languages.name.${original.value}`) };
  if (translation.value === undefined) return t('dojo.exam.translation.none', names);
  if (translation.value === 'whole') return t(`dojo.exam.translation.whole.${subject}`, names);
  const left = form.value.questions.filter((one) => translationState(one, other.value, current.value.questions.find(({ id }) => id === one.id)) !== 'whole').length;
  return t('dojo.exam.translation.left', { ...names, count: n(left) }, left);
});

const RULES = 'rules';
/** The first question worth correcting, or the first; an exam without any opens on its rules. */
const firstToOpen = ({ questions }: Exam): string => (questions.find(isOftenMissed) ?? questions[0])?.id ?? RULES;
const open = ref(firstToOpen(props.exam));
/** Whether what is open was asked for: on a narrow screen it takes the place of the index, which comes first. */
const entered = ref(false);
const at = computed(() => form.value.questions.findIndex(({ id }) => id === open.value));
const question = computed(() => form.value.questions[at.value]);
const tally = computed(() => current.value.questions.find(({ id }) => id === open.value));

/** The focus takes the first of these that can be used. */
async function focusOn(...selectors: readonly string[]): Promise<void> {
  await nextTick();
  for (const selector of selectors) {
    const control = root.value?.querySelector<HTMLButtonElement>(selector);
    if (control != null && control.disabled !== true) return control.focus();
  }
}
const HEADING = '[data-part="exam-heading"]';
const INVALID = '.exam__centre [aria-invalid="true"], .exam__centre [data-invalid="true"]';
const ADD = '[data-part="exam-question-add"]';
/** Why nothing was saved is said at the top of the page, far from what saves. */
const MOVED = '[data-part="exam-conflict"], [data-part="exam-moved-on"]';
function choose(item: string, ...focus: readonly string[]): void {
  open.value = item;
  entered.value = true;
  void focusOn(...(focus.length > 0 ? focus : [HEADING]));
}
function showIndex(focus: string): void {
  entered.value = false;
  void focusOn(focus);
}

const said = ref('');
const write = (written: QuestionForm): void => void (form.value = { ...form.value, questions: form.value.questions.map((one) => (one.id === written.id ? reworded(one, written) : one)) });
function add(): void {
  const added = newQuestion(props.exam.kind === 'COURSE' ? current.value.articles : []);
  form.value = { ...form.value, questions: [...form.value.questions, added] };
  said.value = '';
  choose(added.id, '[data-part="exam-question-text"] textarea');
}
function move(offset: -1 | 1): void {
  const order = movedIds(form.value.questions.map(({ id }) => id), open.value, offset);
  if (order === undefined) return;
  form.value = { ...form.value, questions: order.flatMap((id) => form.value.questions.find((one) => one.id === id) ?? []) };
  said.value = t('dojo.exam.moved', { position: n(order.indexOf(open.value) + 1), count: n(order.length) });
  const [up, down] = ['[data-part="exam-question-up"]', '[data-part="exam-question-down"]'];
  void focusOn(...(offset === -1 ? [up, down] : [down, up]));
}
function remove(): void {
  const gone = at.value;
  const left = form.value.questions.filter((_, index) => index !== gone);
  form.value = { ...form.value, questions: left };
  said.value = t('dojo.exam.removed', { number: n(gone + 1) });
  const next = left[gone] ?? left[gone - 1];
  if (next !== undefined) choose(next.id, '[data-part="exam-question-remove"]');
  else {
    open.value = RULES;
    showIndex(ADD);
  }
}

const faults = shallowRef<ExamFaults>({ byQuestion: {} });
const refusal = ref<ExamRefusal>();
const conflict = shallowRef<Exam>();
const movedOn = ref(false);
const settled = ref(false);
const busy = ref(false);
function forget(): void {
  faults.value = { byQuestion: {} };
  refusal.value = undefined;
  conflict.value = undefined;
  movedOn.value = false;
}
/** Shows an exam as the API has it, in place of what was on screen. */
function adopt(exam: Exam): void {
  forget();
  current.value = exam;
  version = exam.version;
  form.value = examForm(exam);
  saved.value = examForm(exam);
  if (open.value !== RULES && exam.questions.every(({ id }) => id !== open.value)) open.value = firstToOpen(exam);
  emit('changed', exam);
}

/** Says what is wrong, opens the first of what has something wrong and takes the agent to its field. */
function mark(found: ExamFaults): void {
  faults.value = found;
  if (found.passMark !== undefined || found.attemptsPerDay !== undefined) return choose(RULES, INVALID);
  if (found.questions !== undefined) {
    language.value = original.value;
    open.value = RULES;
    return showIndex(ADD);
  }
  const first = form.value.questions.find(({ id }) => found.byQuestion[id] !== undefined);
  if (first === undefined) return;
  const { translation: said, ...own } = found.byQuestion[first.id] ?? {};
  language.value = said !== undefined && Object.keys(own).length === 0 ? other.value : original.value;
  choose(first.id, INVALID);
}
const saying = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
const needed = computed(() => {
  const [mark, count] = [Number(form.value.passMark), form.value.questions.length];
  return count === 0 || !Number.isInteger(mark) || mark < 1 || mark > 100 ? undefined : t('dojo.exam.needed', { needed: n(answersNeeded(mark, count)), count: n(count) });
});
const rulesSummary = computed(() => {
  const [passMark, attempts, count] = [Number(form.value.passMark), Number(form.value.attemptsPerDay), form.value.questions.length];
  const perDay = Number.isInteger(attempts) && attempts >= 1 ? t('dojo.exam.perDay', { count: n(attempts) }, attempts) : '';
  if (count === 0 || !Number.isInteger(passMark) || passMark < 1 || passMark > 100 || perDay === '') return perDay;
  return t('dojo.exam.rulesSummary', { needed: n(answersNeeded(passMark, count)), count: n(count), attempts: perDay });
});
/** How people do, in one line at the head. */
const fact = computed(() => {
  const { answered, passed } = current.value;
  if (answered === 0) return t('dojo.exam.fact.none');
  if (answered === 1) return t(`dojo.exam.fact.${passed === 0 ? 'singleFailed' : 'single'}`);
  if (passed === 0) return t('dojo.exam.fact.nobody', { count: n(answered) });
  return passed === answered ? t('dojo.exam.fact.all', { count: n(answered) }) : t('dojo.exam.fact.some', { count: n(answered), passed: n(passed) }, passed);
});
const of = computed(() => (subject === 'course' ? { section: t('shell.dojo.courses'), root: '/dojo/courses' } : { section: t('shell.dojo.articles'), root: '/dojo' }));
const to = computed(() => `${subject === 'course' ? '/dojo/courses' : '/dojo/articles'}/${current.value.id}`);
const questionsError = computed(() => {
  const reason = faults.value.questions;
  return reason === undefined ? undefined : t(`dojo.exam.reasons.questions.${reason}`);
});
const formError = computed(() => {
  if (!isFaultless(faults.value)) return t('dojo.article.fixErrors');
  return refusal.value === undefined ? undefined : saying(refusal.value.code);
});

/** The API refused what was sent. When the exam moved on, what is saved is read: beside what the agent changed, or in its place when they had changed nothing. */
async function answer(outcome: ExamRefusal, sent: ExamForm): Promise<void> {
  const { code, field, reason = '', question } = outcome;
  if (code === 'CONCURRENT_MODIFICATION') {
    try {
      const latest = await props.actions.read();
      if (dirty.value) conflict.value = latest;
      else {
        adopt(latest);
        movedOn.value = true;
      }
      void focusOn(MOVED);
    } catch (error) {
      refusal.value = { code: problemCode(error) };
    }
    return;
  }
  const refused = question === undefined ? undefined : sent.questions[question - 1];
  if (refused !== undefined) mark({ byQuestion: { [refused.id]: { [partRefused(reason)]: reason } } });
  else if (field === 'passMark' || field === 'attemptsPerDay') mark({ [field]: 'INVALID', byQuestion: {} });
  else refusal.value = outcome;
}

async function save(): Promise<void> {
  if (busy.value) return;
  forget();
  const found = examFaults(form.value, subject, current.value.articles);
  if (!isFaultless(found)) {
    mark(found);
    return;
  }
  busy.value = true;
  try {
    const sent = examForm(form.value);
    const outcome = await props.actions.save(version, examContent(sent));
    if (!outcome.ok) {
      await answer(outcome, sent);
      return;
    }
    version = outcome.version;
    saved.value = sent;
    settled.value = true;
    void readFacts();
  } finally {
    busy.value = false;
  }
}
/** Its state, who changed it last and how it goes, after a save. A later version is left for the next change to find: what is on screen was not written over it. */
async function readFacts(): Promise<void> {
  try {
    const read = await props.actions.read();
    if (read.version !== version) return;
    current.value = read;
    [form.value, saved.value] = [withoutConfirmed(form.value, saved.value), withoutConfirmed(saved.value, saved.value)];
    emit('changed', read);
  } catch {
    // It is saved: only the facts beside it are left as they were.
  }
}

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
const editedLast = computed(() => editionOf(conflict.value ?? current.value));
function editionOf({ updatedAt, updatedBy }: Exam): string | undefined {
  if (updatedAt === null) return undefined;
  const date = formatDateTime(updatedAt, locale.value);
  return updatedBy === null ? t('dojo.article.editedOn', { date }) : t('dojo.article.editedAt', { date, name: updatedBy.displayName });
}
function rightOf({ kind, options, answer: right }: SavedQuestion): string {
  if (kind === 'TRUE_FALSE') return right === null ? '' : t(`dojo.exam.${right}`);
  return options.flatMap((option) => (option.right ? [option.text] : [])).join(', ');
}
const saveState = computed(() => (dirty.value ? t('dojo.article.unsaved') : settled.value ? t('dojo.article.saved') : ''));
</script>

<template>
  <div
    ref="root"
    class="exam"
    data-part="exam-editor"
  >
    <div class="exam__head">
      <nav
        :aria-label="t('dojo.exam.where')"
        class="exam__crumbs"
      >
        <NuxtLink :to="of.root">
          {{ of.section }}
        </NuxtLink>
        <UiIcon
          name="chevron-right"
          :size="14"
        />
        <NuxtLink
          :to="to"
          data-part="back"
        >
          {{ current.title }}
        </NuxtLink>
        <!-- Its mark goes with it to the next line. -->
        <span class="exam__here">
          <UiIcon
            name="chevron-right"
            :size="14"
          />
          <span aria-current="page">{{ t('dojo.exam.title') }}</span>
        </span>
      </nav>
      <div class="exam__facts">
        <span
          v-if="context"
          data-part="context"
        >{{ context }}</span>
        <UiStateTag
          :state="current.enabled ? 'on' : 'off'"
          data-part="exam-status"
        />
        <span data-part="exam-fact">{{ fact }}</span>
      </div>
    </div>

    <UiNotice
      v-if="movedOn"
      tone="warning"
      tabindex="-1"
      data-part="exam-moved-on"
    >
      {{ t('dojo.exam.conflict.updated') }}
    </UiNotice>
    <UiNotice
      v-if="conflict"
      tone="warning"
      :title="t('dojo.exam.conflict.title')"
      tabindex="-1"
      data-part="exam-conflict"
    >
      <p>{{ t('dojo.exam.conflict.text') }} {{ editedLast }}.</p>
      <details>
        <summary>{{ t('dojo.exam.conflict.see') }}</summary>
        <ol class="exam__saved">
          <li
            v-for="question in conflict.questions"
            :key="question.id"
          >
            <span class="cfg-strong">{{ question.text }}</span>
            <span class="exam__right">{{ t('dojo.exam.answer') }}: {{ rightOf(question) }}</span>
          </li>
        </ol>
      </details>
      <template #actions>
        <UiButton
          variant="secondary"
          data-part="exam-keep-mine"
          @click="keepMine"
        >
          {{ t('dojo.exam.conflict.keepMine') }}
        </UiButton>
        <UiButton
          variant="quiet"
          data-part="exam-use-saved"
          @click="useSaved"
        >
          {{ t('dojo.exam.conflict.useSaved') }}
        </UiButton>
      </template>
    </UiNotice>

    <div class="exam__languages">
      <LanguageTabs
        v-model="language"
        :original="original"
        :marks="languageMarks"
      />
      <UiNotice
        v-if="translating"
        tone="fact"
        data-part="exam-translation-note"
      >
        {{ translationNote }}
      </UiNotice>
    </div>

    <p
      class="sr-only"
      role="status"
      data-part="exam-moved"
    >
      {{ said }}
    </p>

    <div class="exam__body">
      <div
        class="exam__columns"
        data-part="exam-columns"
        :data-view="entered ? 'item' : 'index'"
      >
        <!-- Where the index is alone, the heading of what is open is not on screen. -->
        <h1 class="exam__narrow-title">
          {{ t('dojo.exam.title') }}
        </h1>
        <ExamIndex
          class="exam__index"
          :open="question ? question.id : RULES"
          :questions="form.questions"
          :saved="current.questions"
          :articles="current.articles"
          :rules-summary="rulesSummary"
          :faults="faults"
          :error="questionsError"
          :translating="translating"
          @choose="choose"
          @add="add"
        />
        <form
          :id="formId"
          class="exam__centre"
          novalidate
          @submit.prevent="save"
        >
          <UiButton
            class="exam__all"
            variant="quiet"
            data-part="exam-all"
            @click="showIndex(`[data-item='${open}']`)"
          >
            <UiIcon
              name="chevron-left"
              :size="18"
            />{{ t('dojo.exam.all') }}
          </UiButton>
          <ExamQuestionTranslation
            v-if="question && translating"
            :key="`${question.id}-${translating}`"
            :model-value="question"
            :number="at + 1"
            :count="form.questions.length"
            :language="translating"
            :original="original"
            :state="translationState(question, translating, tally)"
            :faulty="faults.byQuestion[question.id]?.translation !== undefined"
            @update:model-value="write"
          />
          <ExamQuestion
            v-else-if="question"
            :key="question.id"
            :model-value="question"
            :number="at + 1"
            :count="form.questions.length"
            :for-course="subject === 'course'"
            :article-id="current.id"
            :articles="current.articles"
            :faults="faults.byQuestion[question.id]"
            :tally="tally"
            @update:model-value="write"
            @move="move"
            @remove="remove"
          />
          <ExamRules
            v-else
            v-model="form"
            :subject="subject"
            :faults="faults"
            :needed="needed"
            :empty="form.questions.length === 0"
            :academy-name="academyName"
          />
        </form>
        <div class="exam__side">
          <div
            v-if="question"
            class="exam__card"
          >
            <ExamPreview
              :question="question"
              :number="at + 1"
              :count="form.questions.length"
              :language="language"
              :translated="translating !== undefined"
            />
          </div>
          <ExamResults
            v-else
            :exam="current"
            :contacts="contacts"
            :edited="editionOf(current)"
          />
        </div>
      </div>
    </div>

    <EditorBar
      class="exam__bar"
      part="exam"
      :error="formError"
      :status="saveState"
      :note="t('dojo.exam.keeps')"
    >
      <UiButton
        type="submit"
        :form="formId"
        :busy="busy"
        data-part="exam-save"
      >
        {{ t('common.save') }}
      </UiButton>
    </EditorBar>
  </div>
</template>

<style scoped>
.exam {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  min-width: 0;
  min-height: calc(100vh - var(--work-inset));
  padding-block-start: var(--space-5);
}

.exam > :not(.exam__bar) {
  margin-inline: var(--space-5);
}

/* The bar of an editor, here from edge to edge of the page and at its foot. */
.exam > .exam__bar {
  margin: 0;
  border-radius: 0;
  box-shadow: var(--shadow-raised);
}

.exam__head {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-4);
  align-items: center;
  justify-content: space-between;
}

.exam__crumbs,
.exam__facts {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-1) var(--space-2);
  align-items: center;
  min-width: 0;
  overflow-wrap: anywhere;
}

.exam__crumbs a {
  display: inline-flex;
  align-items: center;
  min-height: var(--tap);
  font-weight: 700;
  text-decoration: underline;
  text-underline-offset: 0.2em;
}

.exam__crumbs span,
.exam__facts {
  color: var(--color-ink-muted);
}

.exam__here {
  display: inline-flex;
  gap: var(--space-2);
  align-items: center;
}

.exam__languages {
  display: grid;
  gap: var(--space-2);
  min-width: 0;
}

.exam__facts {
  gap: var(--space-3);
  font-size: var(--text-sm);
}

.exam__body {
  flex: 1;
  min-width: 0;
  container: exam / inline-size;
}

.exam__columns {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  align-items: start;
}

.exam__centre,
.exam__side {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-3);
  align-content: start;
  min-width: 0;
}

.exam__centre,
.exam__card {
  padding: var(--space-5);
  background: var(--color-surface);
  border-radius: var(--radius-card);
  box-shadow: var(--shadow-raised);
}

.exam__card {
  padding: var(--space-4);
}

.exam__all {
  justify-self: start;
  margin-inline-start: calc(-1 * var(--space-4));
}

.exam__narrow-title {
  margin: 0;
  font-size: var(--text-lg);
}

/* Steps: the index alone, then what was chosen in its place. */
@container exam (max-width: 43.99rem) {
  .exam__columns[data-view='index'] > .exam__centre,
  .exam__columns[data-view='index'] > .exam__side,
  .exam__columns[data-view='item'] > .exam__index,
  .exam__columns[data-view='item'] > .exam__narrow-title {
    display: none;
  }

  .exam__centre,
  .exam__card {
    padding: var(--space-4);
  }
}

@container exam (min-width: 44rem) {
  .exam__columns {
    grid-template-columns: 18rem minmax(0, 1fr);
  }

  .exam__index {
    grid-row: span 2;
  }

  .exam__side {
    grid-column: 2;
  }

  .exam__all,
  .exam__narrow-title {
    display: none;
  }
}

@container exam (min-width: 64rem) {
  .exam__columns {
    grid-template-columns: 18rem minmax(0, 1fr) 20.75rem;
  }

  .exam__index {
    grid-row: auto;
  }

  .exam__side {
    grid-column: auto;
  }
}

.exam__saved {
  display: grid;
  gap: var(--space-2);
  max-height: 24rem;
  margin: 0;
  padding-block: var(--space-2);
  overflow-y: auto;
  overflow-wrap: anywhere;
}

.exam__right {
  display: block;
  font-size: var(--text-sm);
}

.exam summary {
  padding-block: var(--space-3);
  font-weight: 600;
  cursor: pointer;
}

@media (max-width: 63.99rem) {
  .exam {
    min-height: calc(100vh - var(--topbar-height));
  }
}

@media (max-width: 47.99rem) {
  .exam {
    padding-block-start: var(--space-3);
  }

  .exam > :not(.exam__bar) {
    margin-inline: var(--space-3);
  }
}
</style>
