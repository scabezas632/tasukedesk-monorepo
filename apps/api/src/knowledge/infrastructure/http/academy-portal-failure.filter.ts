import { Catch, HttpStatus } from '@nestjs/common';
import { renderMissingPage } from '../../../shared/infrastructure/http/missing-page.js';
import { PageFailureFilter } from '../../../shared/infrastructure/http/page-failure.filter.js';
import type { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';
import { renderFailedAcademyPortal } from './academy-portal-page.js';

/** ADR-0176 §4: what a customer sees when a portal cannot be opened, nor entered. Only on what a browser opens: the token of the academy is asked for by its script. */
@Catch()
export class AcademyPortalFailureFilter extends PageFailureFilter {
  protected override pageOf(status: number, locale: CustomerLanguage): string {
    return status === Number(HttpStatus.NOT_FOUND) ? renderMissingPage(locale) : renderFailedAcademyPortal(locale);
  }
}
