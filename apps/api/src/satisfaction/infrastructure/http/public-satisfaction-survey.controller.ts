import { Body, Controller, Get, Header, Inject, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import {
  satisfactionSurveyPageQuerySchema,
  satisfactionSurveySubmitBodySchema,
  satisfactionSurveyTokenParamSchema,
} from '@tasuke/contracts';
import type { SatisfactionSurveyPageQuery, SatisfactionSurveySubmitBody } from '@tasuke/contracts';
import { CLOCK } from '../../../shared/shared.tokens.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { GetSatisfactionSurveyPage } from '../../application/get-satisfaction-survey-page.js';
import { SubmitSatisfactionSurveyRating } from '../../application/submit-satisfaction-survey-rating.js';
import { renderSatisfactionSurveyPage } from './satisfaction-survey-page.js';
import { surveyCommentOf } from './satisfaction-survey-form.js';
import {
  SATISFACTION_SURVEY_CLAIMS_KEY,
  SATISFACTION_SURVEY_TOKEN_STATUS_KEY,
  type SatisfactionSurveyHttpRequest,
} from './satisfaction-survey-request.js';
import { SatisfactionSurveyAddressGuard } from './satisfaction-survey-address.guard.js';
import { SatisfactionSurveyTokenGuard } from './satisfaction-survey-token.guard.js';

type RedirectSink = { redirect(url: string, statusCode: number): void };

@Controller({ path: 'public/satisfaction-surveys', version: '1' })
@UseGuards(SatisfactionSurveyAddressGuard, SatisfactionSurveyTokenGuard)
export class PublicSatisfactionSurveyController {
  constructor(
    private readonly page: GetSatisfactionSurveyPage,
    private readonly submit: SubmitSatisfactionSurveyRating,
    @Inject(CLOCK) private readonly clock: Clock,
  ) {}

  @Get(':token')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async show(
    @Param({ schema: satisfactionSurveyTokenParamSchema }) token: string,
    @Query({ schema: satisfactionSurveyPageQuerySchema }) query: SatisfactionSurveyPageQuery,
    @Req() request: SatisfactionSurveyHttpRequest,
  ): Promise<string> {
    const view = await this.page.execute({
      claims: request[SATISFACTION_SURVEY_CLAIMS_KEY],
      tokenStatus: request[SATISFACTION_SURVEY_TOKEN_STATUS_KEY],
      acceptLanguage: request.headers?.['accept-language'],
      selectedRating: query.rating,
      thanks: query.thanks === '1',
      now: this.clock.now(),
    });
    return renderSatisfactionSurveyPage(view, formActionOf(token));
  }

  @Post(':token')
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async post(
    @Param({ schema: satisfactionSurveyTokenParamSchema }) token: string,
    @Body({ schema: satisfactionSurveySubmitBodySchema }) body: SatisfactionSurveySubmitBody,
    @Req() request: SatisfactionSurveyHttpRequest,
    @Res({ passthrough: true }) response: RedirectSink & { setHeader(name: string, value: string): void },
  ): Promise<string | void> {
    const claims = request[SATISFACTION_SURVEY_CLAIMS_KEY];
    const reasonIds = body.reasonId === undefined ? [] : Array.isArray(body.reasonId) ? body.reasonId : [body.reasonId];
    const result = await this.submit.execute({
      claims,
      tokenStatus: request[SATISFACTION_SURVEY_TOKEN_STATUS_KEY],
      rating: body.rating,
      reasonIds,
      comment: surveyCommentOf(body.comment),
    });
    if (result.isErr()) {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      const view = await this.page.execute({
        claims,
        tokenStatus: request[SATISFACTION_SURVEY_TOKEN_STATUS_KEY],
        acceptLanguage: request.headers?.['accept-language'],
        selectedRating: body.rating,
        thanks: false,
        now: this.clock.now(),
      });
      return renderSatisfactionSurveyPage({ ...view, invalidRating: true }, formActionOf(token));
    }
    const outcome = result.unwrap();
    if (outcome === 'THANKS') {
      response.redirect(`${formActionOf(token)}?thanks=1`, 303);
      return;
    }
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    const view = await this.page.execute({
      claims,
      tokenStatus: request[SATISFACTION_SURVEY_TOKEN_STATUS_KEY],
      acceptLanguage: request.headers?.['accept-language'],
      selectedRating: undefined,
      thanks: false,
      now: this.clock.now(),
    });
    return renderSatisfactionSurveyPage(
      { ...view, state: outcome === 'EXPIRED' ? 'expired' : 'invalid' },
      formActionOf(token),
    );
  }
}

function formActionOf(token: string): string {
  return `/v1/public/satisfaction-surveys/${encodeURIComponent(token)}`;
}
