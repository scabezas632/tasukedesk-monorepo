import { Controller, Get, Header, HttpCode, Inject, Param, Post, Query, Req, Res, UseGuards, UseInterceptors } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { fieldRequestPageQuerySchema, fieldRequestTokenPathSchema } from '@tasuke/contracts';
import type { FieldRequestPageQuery } from '@tasuke/contracts';
import { publicPageHeadersWith } from '../../../shared/infrastructure/http/public-page-headers.js';
import { CompleteFieldRequest } from '../../application/complete-field-request.js';
import { GetFieldRequestPage } from '../../application/get-field-request-page.js';
import type { GetFieldRequestPageQuery } from '../../application/get-field-request-page.js';
import { customerLimitsOf } from '../../domain/attachment.js';
import { DEFAULT_ATTACHMENT_TYPES } from '../../domain/attachment-type.js';
import { attachmentsConfig } from '../attachments/attachments.config.js';
import { FieldRequestBodyInterceptor } from './field-request-body.interceptor.js';
import { FIELD_REQUEST_SCRIPT_SOURCE } from './field-request-page.script.js';
import { renderFieldRequestPage } from './field-request-page.js';
import type { FieldRequestPageOptions } from './field-request-page.js';
import { FieldRequestAddressGuard, FieldRequestTokenGuard } from './field-request.guards.js';
import type { FieldRequestHttpRequest } from './field-request.http.js';

const HEADERS = publicPageHeadersWith(FIELD_REQUEST_SCRIPT_SOURCE);

type ResponseSink = { status(code: number): void; setHeader(name: string, value: string): void };

/** ADR-0145 §6: the page where a customer completes the fields their ticket misses, opened from the link of an e-mail. Opening it saves nothing. */
@Controller({ path: 'public/field-requests', version: '1' })
@UseGuards(FieldRequestAddressGuard, FieldRequestTokenGuard)
export class PublicFieldRequestController {
  constructor(
    private readonly page: GetFieldRequestPage,
    private readonly complete: CompleteFieldRequest,
    @Inject(attachmentsConfig.KEY) private readonly attachments: ConfigType<typeof attachmentsConfig>,
  ) {}

  @Get(':token')
  @Header('Content-Type', 'text/html; charset=utf-8')
  show(
    @Param({ schema: fieldRequestTokenPathSchema }) path: { token: string },
    @Query({ schema: fieldRequestPageQuerySchema }) query: FieldRequestPageQuery,
    @Req() request: FieldRequestHttpRequest,
    @Res({ passthrough: true }) response: ResponseSink,
  ): Promise<string> {
    return this.render(path.token, request, response, { saved: query.saved === '1' });
  }

  /** 303 to the page when everything sent was taken, so reloading it sends nothing again; 200 with the page when something has to be corrected. */
  @Post(':token')
  @HttpCode(200)
  @UseInterceptors(FieldRequestBodyInterceptor)
  async send(
    @Param({ schema: fieldRequestTokenPathSchema }) path: { token: string },
    @Req() request: FieldRequestHttpRequest,
    @Res({ passthrough: true }) response: ResponseSink,
  ): Promise<string | void> {
    const { fieldRequestClaims: claims, fieldRequestBody: body } = request;
    if (claims === undefined || body === undefined) return this.render(path.token, request, response, { saved: false }, { unreadable: claims !== undefined });
    const outcome = await this.complete.execute({ claims, ...body });
    if (outcome.kind === 'UNAVAILABLE') return this.render(path.token, request, response, { saved: false });
    if (Object.keys(outcome.problems).length > 0) {
      const { answers, replacements, files } = body;
      const replacing = new Set([...Object.keys(replacements), ...files.flatMap((file) => (file.replaces === true ? [file.key] : []))]);
      return this.render(path.token, request, response, { saved: false, problems: outcome.problems, typed: { ...answers, ...replacements }, replacing: [...replacing] }, { partlySaved: outcome.saved });
    }
    this.protect(response);
    response.status(303);
    response.setHeader('Location', `${addressOf(path.token)}${outcome.saved ? '?saved=1' : ''}`);
  }

  private async render(
    token: string,
    request: FieldRequestHttpRequest,
    response: ResponseSink,
    shown: Pick<GetFieldRequestPageQuery, 'saved' | 'problems' | 'typed' | 'replacing'>,
    options: Pick<FieldRequestPageOptions, 'partlySaved' | 'unreadable'> = {},
  ): Promise<string> {
    const view = await this.page.execute({ claims: request.fieldRequestClaims, acceptLanguage: request.headers['accept-language'], ...shown });
    this.protect(response);
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    const { limits, extraTypes } = this.attachments;
    return renderFieldRequestPage(view, { action: addressOf(token), allowedTypes: [...DEFAULT_ATTACHMENT_TYPES, ...extraTypes], maxFileBytes: customerLimitsOf(limits).maxFileBytes, ...options });
  }

  private protect(response: ResponseSink): void {
    for (const [name, value] of Object.entries(HEADERS)) response.setHeader(name, value);
  }
}

/** The page's own address, relative to itself: `API_PUBLIC_URL` may have a path the proxy takes out, and an address from the root would send the answers outside the API. */
const addressOf = (token: string): string => `./${encodeURIComponent(token)}`;
