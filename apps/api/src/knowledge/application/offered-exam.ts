import type { ExamRepository } from '../domain/exam.repository.js';
import type { AskedExam } from '../domain/exam.js';
import type { LearningProgress } from '../domain/learning-progress.js';

/** An exam before opening it (ADR-0170 §6). */
export interface OfferedExam extends Omit<AskedExam, 'id'> {
  /** When the customer passed it; `null` while they have not. */
  readonly passedAt: Date | null;
}

export const offerOfExam = (exam: AskedExam | undefined, { exams }: LearningProgress): OfferedExam | null =>
  exam === undefined ? null : { questionCount: exam.questionCount, passMark: exam.passMark, passedAt: exams.get(exam.id)?.passedAt ?? null };

/** The exam of an article or of a course; nothing while it is off. */
export async function askedExamOf(exams: Pick<ExamRepository, 'findById'>, id: string): Promise<AskedExam | undefined> {
  const found = await exams.findById(id);
  return found.isSome() ? found.unwrap().offer : undefined;
}
