import type { WidgetBundle, WidgetBundleFile } from '../../installation/application/ports/widget-bundle.js';
import { WIDGET_BUNDLE_ENCODINGS } from '../../installation/application/ports/widget-bundle.js';
import { isReleaseVersion } from '../../installation/application/widget-bundle.js';
import type { WidgetBundleConfig } from '../../installation/infrastructure/widget-bundle/widget-bundle.config.js';
import type { Option } from '../../shared/kernel/result.js';
import { DoctorStatus, finding } from '../doctor-finding.js';
import type { DoctorFinding } from '../doctor-finding.js';

/**
 * ADR-0113 §3: one bundle the API serves at /v1/widget/{file}, read from `WIDGET_BUNDLE_DIR` as the API reads it at start. Missing is a warning,
 * never a failure: the API starts and answers 404, and only the pages that load that file from the API notice. Facts are the directory, the file, the precompressed
 * forms found and the version of the versioned URL (left out when there is none: no `TASUKE_VERSION`, or one that is not a release).
 */
export function checkWidgetBundle(config: WidgetBundleConfig, file: WidgetBundleFile, bundle: Option<WidgetBundle>): DoctorFinding[] {
  if (bundle.isNone()) return [finding('widget', DoctorStatus.WARN, 'WIDGET_BUNDLE_MISSING', { directory: config.directory, file })];
  const { encoded } = bundle.unwrap();
  const encodings = WIDGET_BUNDLE_ENCODINGS.filter((encoding) => encoded[encoding] !== undefined);
  const version = config.version !== undefined && isReleaseVersion(config.version) ? config.version : undefined;
  return [finding('widget', DoctorStatus.OK, 'WIDGET_BUNDLE_READY', { directory: config.directory, file, encodings, ...(version !== undefined && { version }) })];
}
