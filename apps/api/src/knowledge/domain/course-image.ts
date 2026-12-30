import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';

/**
 * ADR-0182 §3: the drawings an editor chooses from. Only their names are here: `@tasuke/sdk` draws them, and says which one a course without an image has. A name that is stored never
 * changes nor leaves the list.
 */
export const COURSE_DRAWINGS = ['TEAM', 'DOCUMENT', 'CALCULATION', 'CALENDAR', 'PHONE', 'CHART', 'PURCHASE', 'INVOICE', 'DELIVERY', 'SECURITY', 'SETTINGS', 'CONVERSATION'] as const;
export type CourseDrawing = (typeof COURSE_DRAWINGS)[number];

/** ADR-0182 §2: a drawing of the gallery, or an image of the product that somebody uploaded (`ArticleImage`). */
export type CourseImage = { readonly kind: 'DRAWING'; readonly drawing: CourseDrawing } | { readonly kind: 'UPLOADED'; readonly imageId: string };

/** The uploaded one it names, if it is one. */
export const uploadedImageOf = (image: CourseImage | null): string | undefined => (image?.kind === 'UPLOADED' ? image.imageId : undefined);

/** `Err` when it is neither a drawing there is nor the id of an image. */
export function parseCourseImage(image: CourseImage | null): Result<CourseImage | null, 'INVALID'> {
  if (image === null) return Ok(null);
  if (image.kind === 'DRAWING') return COURSE_DRAWINGS.includes(image.drawing) ? Ok({ kind: 'DRAWING', drawing: image.drawing }) : Err('INVALID');
  const imageId = canonicalUuid(image.imageId);
  return imageId === undefined ? Err('INVALID') : Ok({ kind: 'UPLOADED', imageId });
}

export function sameCourseImage(a: CourseImage | null, b: CourseImage | null): boolean {
  if (a?.kind === 'DRAWING') return b?.kind === 'DRAWING' && a.drawing === b.drawing;
  return uploadedImageOf(a) === uploadedImageOf(b) && a?.kind === b?.kind;
}
