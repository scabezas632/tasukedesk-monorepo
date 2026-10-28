import { Body, Controller, Get, Header, HttpCode, Inject, Param, Post, Query, Req, Res, UseGuards } from '@nestjs/common';
import {
  satisfactionSurveyPageQuerySchema,
  satisfactionSurveySubmitBodySchema,
  satisfactionSurveyTokenPathSchema,
} from '@tasuke/contracts';
import type { SatisfactionSurveyPageQuery, SatisfactionSurveySubmitBody } from '@tasuke/contracts';
import { CLOCK } from '../../../shared/shared.tokens.js';
import type { Clock } from '../../../shared/kernel/clock.js';
import { GetSatisfactionSurveyPage } from '../../application/get-satisfaction-survey-page.js';
import { SubmitSatisfactionSurveyRating } from '../../application/submit-satisfaction-survey-rating.js';
import { renderSatisfactionSurveyPage } from './satisfaction-survey-page.js';
import {
  SATISFACTION_SURVEY_CLAIMS_KEY,
  SATISFACTION_SURVEY_TOKEN_STATUS_KEY,
  type SatisfactionSurveyHttpRequest,
} from './satisfaction-survey-request.js';
import { SatisfactionSurveyAddressGuard } from './satisfaction-survey-address.guard.js';
import { SatisfactionSurveyTokenGuard } from './satisfaction-survey-token.guard.js';

type ResponseSink = { status(code: number): void; setHeader(name: string, value: string): void };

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
    @Param({ schema: satisfactionSurveyTokenPathSchema }) path: { token: string },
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
    return renderSatisfactionSurveyPage(view, formActionOf(path.token));
  }

  @Post(':token')
  // A POST that renders a page (the optional reasons after a low rating, or the page again for an invalid or expired link or a refused rating) is a 200: nothing is created. A recorded rating is the 303 to the thanks page.
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async post(
    @Param({ schema: satisfactionSurveyTokenPathSchema }) path: { token: string },
    @Body({ schema: satisfactionSurveySubmitBodySchema }) body: SatisfactionSurveySubmitBody,
    @Req() request: SatisfactionSurveyHttpRequest,
    @Res({ passthrough: true }) response: ResponseSink,
  ): Promise<string | void> {
    const claims = request[SATISFACTION_SURVEY_CLAIMS_KEY];
    const reasonIds = body.reasonId === undefined ? [] : Array.isArray(body.reasonId) ? body.reasonId : [body.reasonId];
    const result = await this.submit.execute({
      claims,
      tokenStatus: request[SATISFACTION_SURVEY_TOKEN_STATUS_KEY],
      rating: body.rating,
      reasonIds,
      comment: body.comment ?? null,
      reasonsOffered: body.reasonsOffered === '1',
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
      return renderSatisfactionSurveyPage({ ...view, invalidRating: true }, formActionOf(path.token));
    }
    const outcome = result.unwrap();
    if (outcome === 'ASK_REASONS') {
      response.setHeader('Content-Type', 'text/html; charset=utf-8');
      const view = await this.page.execute({
        claims,
        tokenStatus: request[SATISFACTION_SURVEY_TOKEN_STATUS_KEY],
        acceptLanguage: request.headers?.['accept-language'],
        selectedRating: body.rating,
        thanks: false,
        now: this.clock.now(),
      });
      const asked = view.state === 'form' ? { ...view, state: 'reasons' as const, comment: body.comment ?? null } : view;
      return renderSatisfactionSurveyPage(asked, formActionOf(path.token));
    }
    if (outcome === 'THANKS') {
      response.status(303);
      response.setHeader('Location', `${formActionOf(path.token)}?thanks=1`);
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
      formActionOf(path.token),
    );
  }
}

function formActionOf(token: string): string {
  return `/v1/public/satisfaction-surveys/${encodeURIComponent(token)}`;
}
