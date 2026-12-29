import { Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { answerExamRequestSchema, articleLanguageQuerySchema, customerExamSchema } from '@tasuke/contracts';
import type { AnswerExamRequest, ArticleLanguageQuery, CustomerExam } from '@tasuke/contracts';
import { z } from 'zod';
import { AllowsPortalSession, ContactAuthGuard, CurrentContact } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import type { ContactActor } from '../../../contacts/infrastructure/http/contact-auth.guard.js';
import { ApiOk } from '../../../shared/infrastructure/http/openapi/api-ok.decorator.js';
import { ApiProblems } from '../../../shared/infrastructure/http/openapi/api-problems.decorator.js';
import { orProblem } from '../../../shared/infrastructure/http/or-problem.js';
import { AnswerExam, GetCustomerExam } from '../../application/customer-exams.js';
import type { CustomerExam as CustomerExamState } from '../../application/customer-exams.js';

const examPath = z.object({ id: z.string().min(1).max(100) });
type ExamPath = z.infer<typeof examPath>;

const customerExam = ({ passedAt, nextAttemptAt, questions, last, ...exam }: CustomerExamState): CustomerExam => ({
  ...exam,
  passedAt: passedAt?.toISOString() ?? null,
  nextAttemptAt: nextAttemptAt?.toISOString() ?? null,
  questions: questions.map((question) => ({ ...question, options: [...question.options] })),
  last: last === null ? null : { ...last, answeredAt: last.answeredAt.toISOString(), missed: [...last.missed] },
});

/** The exam of an article or of a course, as a customer takes it (ADR-0170 §6), under `/v1/me`. Only a customer gets in; the use cases decide of which product (golden rule 9). */
@Controller({ path: 'me/exams', version: '1' })
@UseGuards(ContactAuthGuard)
@AllowsPortalSession()
export class CustomerExamsController {
  constructor(
    private readonly getExam: GetCustomerExam,
    private readonly answerExam: AnswerExam,
  ) {}

  /** The exam, under the id of its article or its course, and what the customer has ahead of them in it. It never says what is right, and comes whole in the `language` they read or else in the original one (ADR-0172 §6). 404 `EXAM_NOT_FOUND` for any other, one that is off included. */
  @Get(':id')
  @ApiOk(customerExamSchema)
  @ApiProblems(401, 403, 404, 422, 500, 503)
  async read(@Param({ schema: examPath }) path: ExamPath, @Query({ schema: articleLanguageQuerySchema }) { language }: ArticleLanguageQuery, @CurrentContact() actor: ContactActor): Promise<CustomerExam> {
    return customerExam(orProblem(await this.getExam.execute({ actor, examId: path.id, language })));
  }

  /**
   * Corrects an attempt, and answers the exam as it is left: how it went, and what is missing to try again. Passing it completes the article, or the course once its articles are completed. What
   * they chose is forgotten; how it went is kept twelve months, and that they passed until it is erased (§10). 409, and no attempt is spent: `EXAM_CHANGED`, `EXAM_ALREADY_ANSWERED` or
   * `EXAM_ATTEMPTS_EXHAUSTED`.
   */
  @Post(':id/attempts')
  @HttpCode(200)
  @ApiOk(customerExamSchema)
  @ApiProblems(400, 401, 403, 404, 409, 422, 500, 503)
  async answer(@Param({ schema: examPath }) path: ExamPath, @Body({ schema: answerExamRequestSchema }) body: AnswerExamRequest, @CurrentContact() actor: ContactActor): Promise<CustomerExam> {
    return customerExam(orProblem(await this.answerExam.execute({ actor, examId: path.id, ...body })));
  }
}
