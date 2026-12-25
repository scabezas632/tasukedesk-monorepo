<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue';
import type { Exam, ExamQuestion } from '@tasuke/sdk';
import { answersNeeded, examContent, examFaults, examForm, isFaultless, MAX_ATTEMPTS_PER_DAY, partRefused, sameExam } from '../../utils/exams';
import type { ExamActions, ExamFaults, ExamForm, ExamRefusal } from '../../utils/exams';
import { formatDateTime } from '../../utils/format';
import { problemCode, problemMessageKey } from '../../utils/problem';
import UiButton from '../ui/UiButton.vue';
import UiCheckbox from '../ui/UiCheckbox.vue';
import UiInput from '../ui/UiInput.vue';
import UiNotice from '../ui/UiNotice.vue';
import UiStateTag from '../ui/UiStateTag.vue';
import CertificateOption from './CertificateOption.vue';
import CompleterList from './CompleterList.vue';
import EditorBar from './EditorBar.vue';
import EditorColumns from './EditorColumns.vue';
import ExamQuestions from './ExamQuestions.vue';

/**
 * ADR-0170 §6, §9: the exam of an article or of a learning path, for whoever publishes in its product. While the customers are not asked for it, it may be saved half written; once they are, what
 * is saved is what they get, at once, so it stays whole. It says how people do, never who answered what.
 *
 * Every change names the version the agent read, so nobody writes over somebody else's: when the exam moved on, what was changed here stays and the agent chooses between it and what is saved.
 * The editor holds the exam from the moment it opens (`exam` is read once) and tells its page what it became (`changed`).
 */
const props = defineProps<{ exam: Exam; academyName: string | null; contacts?: boolean; actions: ExamActions }>();
const emit = defineEmits<{ changed: [exam: Exam]; dirty: [dirty: boolean] }>();
const { t, te, n, locale } = useI18n();
const root = useTemplateRef<HTMLElement>('root');
const subject = props.exam.kind === 'PATH' ? 'path' : 'article';

const current = shallowRef(props.exam);
/** The version the next change names: the one of what is on screen. */
let version = props.exam.version;
const form = ref<ExamForm>(examForm(props.exam));
const saved = ref<ExamForm>(examForm(props.exam));
const dirty = computed(() => !sameExam(form.value, saved.value));
watch(dirty, (value) => emit('dirty', value), { immediate: true });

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
  emit('changed', exam);
}

/** Says what is wrong and takes the agent to the first of it. */
function mark(found: ExamFaults): void {
  faults.value = found;
  void nextTick(() => root.value?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid="true"]')?.focus());
}
const said = (code: string): string => t(problemMessageKey(code, (key) => te(key)));
const needed = computed(() => {
  const [mark, count] = [Number(form.value.passMark), form.value.questions.length];
  return count === 0 || !Number.isInteger(mark) || mark < 1 || mark > 100 ? undefined : t('dojo.exam.needed', { needed: n(answersNeeded(mark, count)), count: n(count) });
});
const questionsError = computed(() => {
  const reason = faults.value.questions;
  return reason === undefined ? undefined : t(`dojo.exam.reasons.questions.${reason}`);
});
const formError = computed(() => {
  if (!isFaultless(faults.value)) return t('dojo.article.fixErrors');
  return refusal.value === undefined ? undefined : said(refusal.value.code);
});

/** The API refused what was sent. When the exam moved on, what is saved is read: beside what the agent changed, or in its place when they had changed nothing. */
async function answer(outcome: ExamRefusal, sent: ExamForm): Promise<void> {
  const { code, field, reason = '', question } = outcome;
  if (code === 'CONCURRENT_MODIFICATION') {
    try {
      const latest = await props.actions.read();
      if (dirty.value) {
        conflict.value = latest;
        return;
      }
      adopt(latest);
      movedOn.value = true;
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
function rightOf({ kind, options, answer: right }: ExamQuestion): string {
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
    <UiNotice
      v-if="movedOn"
      tone="warning"
      data-part="exam-moved-on"
    >
      {{ t('dojo.exam.conflict.updated') }}
    </UiNotice>
    <UiNotice
      v-if="conflict"
      tone="warning"
      :title="t('dojo.exam.conflict.title')"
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

    <EditorColumns>
      <form
        class="cfg-card exam__form"
        novalidate
        @submit.prevent="save"
      >
        <section class="exam__settings">
          <h2>{{ t('dojo.exam.settings') }}</h2>
          <div>
            <UiCheckbox
              v-model="form.enabled"
              :label="t(`dojo.exam.enabled.${subject}`)"
              data-part="exam-enabled"
            />
            <p class="exam__hint">
              {{ t('dojo.exam.enabledHint') }}
            </p>
          </div>
          <div class="exam__numbers">
            <UiInput
              v-model="form.passMark"
              type="number"
              :label="t('dojo.exam.passMark')"
              :hint="needed"
              :error="faults.passMark && t('dojo.exam.reasons.passMark')"
              :control-attrs="{ min: '1', max: '100', step: '1', inputmode: 'numeric' }"
              data-part="exam-pass-mark"
            />
            <UiInput
              v-model="form.attemptsPerDay"
              type="number"
              :label="t('dojo.exam.attemptsPerDay')"
              :hint="t('dojo.exam.attemptsHint')"
              :error="faults.attemptsPerDay && t('dojo.exam.reasons.attemptsPerDay', { max: n(MAX_ATTEMPTS_PER_DAY) })"
              :control-attrs="{ min: '1', max: String(MAX_ATTEMPTS_PER_DAY), step: '1', inputmode: 'numeric' }"
              data-part="exam-attempts"
            />
          </div>
          <UiCheckbox
            v-model="form.shuffled"
            :label="t('dojo.exam.shuffled')"
            data-part="exam-shuffled"
          />
          <CertificateOption
            v-if="subject === 'article'"
            v-model="form.certificate"
            of="article"
            :academy-name="academyName"
          />
        </section>
        <ExamQuestions
          v-model="form.questions"
          :of-path="subject === 'path'"
          :articles="current.articles"
          :saved="current.questions"
          :faults="faults.byQuestion"
          :error="questionsError"
        />
        <EditorBar
          part="exam"
          :error="formError"
          :status="saveState"
        >
          <UiButton
            type="submit"
            :busy="busy"
            data-part="exam-save"
          >
            {{ t('common.save') }}
          </UiButton>
        </EditorBar>
      </form>

      <template #side>
        <section
          class="cfg-card exam__facts"
          :aria-label="t('dojo.exam.details')"
          data-part="exam-facts"
        >
          <p>
            <UiStateTag
              :state="current.enabled ? 'on' : 'off'"
              data-part="exam-status"
            />
          </p>
          <p data-part="exam-note">
            {{ t(`dojo.exam.notes.${current.enabled ? 'on' : 'off'}.${subject}`) }}
          </p>
          <p v-if="current.enabled">
            {{ t('dojo.exam.changes') }}
          </p>
          <p
            v-if="editionOf(current)"
            class="cfg-muted"
          >
            {{ editionOf(current) }}
          </p>
        </section>
        <section
          v-if="current.enabled || current.answered > 0"
          class="cfg-card exam__facts"
          data-part="exam-results"
        >
          <h2>{{ t('dojo.exam.results.title') }}</h2>
          <p v-if="current.answered === 0">
            {{ t('dojo.exam.results.none') }}
          </p>
          <p v-else>
            {{ t('dojo.exam.results.answered', { count: n(current.answered) }, current.answered) }}
            {{ t('dojo.exam.results.passed', { count: n(current.passed) }, current.passed) }}
          </p>
          <p class="cfg-muted">
            {{ t('dojo.exam.results.answers') }}
          </p>
        </section>
        <CompleterList
          v-if="current.version > 0"
          :id="current.id"
          :kind="subject"
          exam
          :contacts="contacts"
        />
      </template>
    </EditorColumns>
  </div>
</template>

<style scoped>
.exam,
.exam__form,
.exam__settings,
.exam__facts {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-4);
  min-width: 0;
}

.exam__form {
  gap: var(--space-6);
}

.exam__settings {
  gap: var(--space-3);
}

.exam__facts {
  gap: var(--space-2);
}

.exam h2,
.exam__facts p,
.exam__hint {
  margin: 0;
  overflow-wrap: anywhere;
}

.exam h2 {
  font-size: var(--text-md);
}

.exam__hint {
  font-size: var(--text-sm);
  color: var(--color-ink-muted);
}

.exam__numbers {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
  gap: var(--space-3) var(--space-4);
  align-items: start;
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
</style>
