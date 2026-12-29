import { Body, Controller, Get, Param, Put, Query, UseGuards } from '@nestjs/common';
import { completerListSchema, examSavedSchema, examSchema, listCompletersQuerySchema, saveExamRequestSchema } from '@tasuke/contracts';
import type { CompleterList, Exam, ExamSaved, ListCompletersQuery, SaveExamRequest } from '@tasuke/contracts';
import { z } from 'zod';
import type { AgentActorRef } from '../../../identity/application/actor-ref.assembler.js';
import { AgentAuthGuard, CurrentActor } from '../../../identity/infrastructure/http/agent-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { GetExam, ListExamPassers, SaveExam } from '../../application/exam-editing.js';
import type { ExamReference } from '../../application/exam-editing.js';
import { completerList } from './completion.views.js';

/** Which exam: that of an article or that of a course, by the id of either. */
const examPath = z.object({ kind: z.enum(['article', 'course']), id: z.string().min(1).max(100) });
type ExamPath = z.infer<typeof examPath>;

const referenceOf = (actor: AgentActorRef, { kind, id }: ExamPath): ExamReference => ({ actor, kind: kind === 'article' ? 'ARTICLE' : 'COURSE', id });

/** The exams of a product, for its editors (ADR-0170 §6, §9). Agents only: never a customer token nor a product API key. To anybody else an exam answers what its article or its course does. */
@Controller({ path: 'knowledge/exams', version: '1' })
@UseGuards(AgentAuthGuard)
export class ExamsController {
  constructor(
    private readonly getExam: GetExam,
    private readonly saveExam: SaveExam,
    private readonly listPassers: ListExamPassers,
  ) {}

  /** The exam with what is right in it, and how it goes: how many people, never who. One that nobody wrote has the values it starts with, and version 0. */
  @Get(':kind/:id')
  @ApiOk(examSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async read(@Param({ schema: examPath }) path: ExamPath, @CurrentActor() actor: AgentActorRef): Promise<Exam> {
    const { questions, articles, updatedAt, ...view } = orProblem(await this.getExam.execute(referenceOf(actor, path)));
    return { ...view, questions: questions.map((question) => ({ ...question, options: [...question.options], translations: question.translations.map((translation) => ({ ...translation, options: [...translation.options] })) })), articles: [...articles], updatedAt: updatedAt?.toISOString() ?? null };
  }

  /**
   * Writes the whole exam. The customers of one that is `enabled` get it at once, so it has to be complete: 422 `INVALID_EXAM` names the field, and in `question` which one, counted from 1.
   * When it asks something else it is another exam, and whoever passed the one before keeps it. 409 `CONCURRENT_MODIFICATION` when somebody changed it since `expectedVersion`.
   */
  @Put(':kind/:id')
  @ApiOk(examSavedSchema)
  @ApiProblems(401, 403, 404, 409, 422, 500)
  async save(@Param({ schema: examPath }) path: ExamPath, @Body({ schema: saveExamRequestSchema }) { expectedVersion, ...content }: SaveExamRequest, @CurrentActor() actor: AgentActorRef): Promise<ExamSaved> {
    return orProblem(await this.saveExam.execute({ ...referenceOf(actor, path), expectedVersion, content }));
  }

  /** Who passed it, the last one first, by name and company; never their e-mail nor how many attempts it took them. */
  @Get(':kind/:id/passes')
  @ApiOk(completerListSchema)
  @ApiProblems(401, 403, 404, 422, 500)
  async passes(@Param({ schema: examPath }) path: ExamPath, @Query({ schema: listCompletersQuerySchema }) page: ListCompletersQuery, @CurrentActor() actor: AgentActorRef): Promise<CompleterList> {
    return completerList(orProblem(await this.listPassers.execute({ ...referenceOf(actor, path), ...page })));
  }
}
