import { computed, ref, shallowRef, watch } from 'vue';
import type { Exam } from '@tasuke/sdk';
import { examActions, isUnreviewed } from '../utils/exams';
import type { ExamSubject } from '../utils/exams';

/**
 * ADR-0170 §6: the exam of an article or of a learning path as what is beside it tells it. It is read again when `version` moves: a saved path may no longer have the article where a question is
 * reviewed. Nothing is read while there is no id (a path not saved yet).
 */
export function useDojoExam(subject: () => ExamSubject, id: () => string | undefined, version: () => number | undefined) {
  const api = useApi();
  const exam = shallowRef<Exam>();
  const failure = ref<unknown>();
  let generation = 0;
  async function load(): Promise<void> {
    const [mine, asked] = [++generation, id()];
    if (asked === undefined) return;
    try {
      const read = await examActions((url, options) => api(url, options as Parameters<typeof api>[1]), subject(), asked).read();
      if (mine !== generation) return;
      exam.value = read;
      failure.value = undefined;
    } catch (error) {
      if (mine === generation) failure.value = error;
    }
  }
  watch([subject, id], () => {
    exam.value = undefined;
    failure.value = undefined;
  });
  watch([subject, id, version], load, { immediate: true });
  const count = computed(() => exam.value?.questions.length ?? 0);
  const unreviewed = computed(() => (exam.value === undefined ? 0 : exam.value.questions.filter((question) => isUnreviewed(question, exam.value?.articles ?? [])).length));
  return { exam, failure, load, count, unreviewed };
}
export type DojoExam = ReturnType<typeof useDojoExam>;
