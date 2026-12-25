import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { WidgetBundleNotFoundError } from '../domain/widget-bundle.errors.js';
import type { WidgetBundle, WidgetBundleFile, WidgetBundleSource } from './ports/widget-bundle.js';

/** A release version (semantic versioning 2.0.0, bounded): the only text the versioned URL's segment can be (ADR-0113 §1). */
const RELEASE_VERSION = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
const MAX_VERSION_LENGTH = 64;

export const isReleaseVersion = (text: string): boolean => text.length <= MAX_VERSION_LENGTH && RELEASE_VERSION.test(text);

/** The stable URL asks for no version; the versioned one names the version it pins. */
export interface GetWidgetBundleQuery {
  readonly file: WidgetBundleFile;
  readonly version?: string;
}

/**
 * ADR-0113 §1, §3: a bundle the installation ships (the widget's or the academy's), for the stable URL (whatever version runs) or for the versioned one, which exists only for the
 * version that runs, and only when the installation knows it (`TASUKE_VERSION`, decision 7) and it is a release version. Public: no actor, nothing per product.
 */
export class GetWidgetBundle {
  constructor(
    private readonly source: WidgetBundleSource,
    /** The version this API runs (`TASUKE_VERSION`), `undefined` for a local build. */
    private readonly runningVersion: string | undefined,
  ) {}

  execute(query: GetWidgetBundleQuery): Result<WidgetBundle, WidgetBundleNotFoundError> {
    if (query.version !== undefined && !this.isRunning(query.version)) return Err(new WidgetBundleNotFoundError());
    const bundle = this.source.current(query.file);
    return bundle.isSome() ? Ok(bundle.unwrap()) : Err(new WidgetBundleNotFoundError());
  }

  private isRunning(version: string): boolean {
    return this.runningVersion !== undefined && isReleaseVersion(version) && version === this.runningVersion;
  }
}
