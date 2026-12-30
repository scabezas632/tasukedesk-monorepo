import { DomainError } from '../../shared/kernel/domain-error.js';

/**
 * ADR-0113 §1, §3: no widget bundle is served at that address. The file is not in the API's directory (`WIDGET_BUNDLE_DIR`), or the versioned URL names a
 * version that is not the one running (or the installation runs without `TASUKE_VERSION`): the same 404 for all of them, and for an image of Tasu there is not (ADR-0185 §4).
 */
export class WidgetBundleNotFoundError extends DomainError {
  readonly code = 'WIDGET_BUNDLE_NOT_FOUND';
  constructor() {
    super('Widget bundle not found');
  }
}
