import { Catch } from '@nestjs/common';
import { PageFailureFilter } from '../../../shared/infrastructure/http/page-failure.filter.js';
import type { CustomerLanguage } from '../../../shared/kernel/reply-settings.js';
import { renderFailedStatusPage } from './status-page.js';

/** ADR-0173 §8: people open these pages just when something fails, so what keeps one from being shown is answered with a page too, on the controller of these pages only. */
@Catch()
export class StatusPageFailureFilter extends PageFailureFilter {
  protected override pageOf(_status: number, locale: CustomerLanguage): string {
    return renderFailedStatusPage(locale);
  }
}
