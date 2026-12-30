import type { AcademyCourseSummary } from '@tasuke/sdk';
import type { ReactiveController, ReactiveControllerHost } from 'lit';
import { readCourseImage } from '../api/academy-api.js';
import type { WidgetApi } from '../api/widget-api.js';
import { releaseImage, shownImageOf } from './animated-image.js';
import type { ShownImage } from './animated-image.js';

interface ImagesHost extends ReactiveControllerHost {
  readonly api: WidgetApi | undefined;
}

/** The images that were uploaded for the courses on screen (ADR-0182 §2). Each is asked for once, when its course is first drawn, and let go when the academy leaves the page. */
export class CourseImages implements ReactiveController {
  private readonly host: ImagesHost;
  /** By course and image: `undefined` while it is awaited, `null` when it did not come. */
  private images = new Map<string, ShownImage | null | undefined>();

  constructor(host: ImagesHost) {
    this.host = host;
    host.addController(this);
  }

  hostConnected(): void {
    this.host.requestUpdate(); // back on the page: what it let go is asked for again
  }

  hostDisconnected(): void {
    for (const image of this.images.values()) if (image) releaseImage(image);
    this.images = new Map();
  }

  /** The address of the image of a course, which never moves: `undefined` while it is awaited, `null` when it has none or it did not come. */
  of({ id, image }: Pick<AcademyCourseSummary, 'id' | 'image'>): string | null | undefined {
    const { api } = this.host;
    if (image?.kind !== 'UPLOADED' || api === undefined) return null;
    const key = `${id}/${image.imageId}`;
    if (!this.images.has(key)) void this.load(api, key, id, image.imageId);
    const shown = this.images.get(key);
    return shown ? (shown.still ?? shown.url) : shown;
  }

  private async load(api: WidgetApi, key: string, courseId: string, imageId: string): Promise<void> {
    const { images } = this;
    images.set(key, undefined);
    const image = await readCourseImage(api, courseId, imageId)
      .then(shownImageOf)
      .catch(() => undefined);
    if (this.images !== images) {
      if (image !== undefined) releaseImage(image); // the academy left meanwhile
      return;
    }
    images.set(key, image ?? null);
    this.host.requestUpdate();
  }
}
