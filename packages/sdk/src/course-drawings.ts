import { commerce } from './course-gallery/commerce.js';
import { construction } from './course-gallery/construction.js';
import { COLOR_FAMILIES } from './course-gallery/drawing.js';
import type { CoursePicture, Drawing } from './course-gallery/drawing.js';
import { education } from './course-gallery/education.js';
import { finance } from './course-gallery/finance.js';
import { general } from './course-gallery/general.js';
import type { FirstDrawing } from './course-gallery/general.js';
import { health } from './course-gallery/health.js';
import { industry } from './course-gallery/industry.js';
import { technology } from './course-gallery/technology.js';
import { transport } from './course-gallery/transport.js';
import type { CourseDrawing, CourseDrawingVariant, CourseImage } from './generated/models.js';

export type { CoursePicture, DrawnShape } from './course-gallery/drawing.js';

/**
 * ADR-0182 §2, §3, ADR-0184: the drawings of the courses of an academy, which the portal shows and Dojo offers by category, each in two variants of colour. They are Tasuke's own, 16:9, with their colours in every
 * theme. `PURE`: a bundle that draws none (the help button's) carries none.
 */

/** The box they are drawn in. */
export const COURSE_PICTURE_SIZE = { width: 320, height: 180 } as const;

/** Those of each category, in the order they are offered. What the API takes is a flat list of the same names, which a test ties to this one. */
const GALLERY = { GENERAL: general, CONSTRUCTION: construction, HEALTH: health, EDUCATION: education, TRANSPORT: transport, COMMERCE: commerce, INDUSTRY: industry, TECHNOLOGY: technology, FINANCE: finance } as const;

/** ADR-0184: what the gallery is looked through by. It is a matter of the gallery alone: neither the API nor a course knows of it. */
export type CourseDrawingCategory = keyof typeof GALLERY;
const namesOf = <Name extends string>(record: Readonly<Partial<Record<Name, unknown>>>): readonly Name[] => Object.keys(record) as Name[];
export const COURSE_GALLERY: ReadonlyArray<{ readonly category: CourseDrawingCategory; readonly drawings: readonly CourseDrawing[] }> = /* @__PURE__ */ (() =>
  namesOf(GALLERY).map((category) => ({ category, drawings: namesOf<CourseDrawing>(GALLERY[category]) })))();
/** All of them. */
export const COURSE_DRAWINGS: readonly CourseDrawing[] = /* @__PURE__ */ (() => COURSE_GALLERY.flatMap(({ drawings }) => drawings))();
/** The first is on a deep ground and the second on a light one, except in some of `GENERAL`, where it is the other way round. */
export const COURSE_DRAWING_VARIANTS: readonly CourseDrawingVariant[] = ['FIRST', 'SECOND'];

/** The only ones a course may get by itself: one added later is only chosen by hand, so no course changes its drawing with a new version. */
const AUTOMATIC = ['TEAM', 'DOCUMENT', 'CALCULATION', 'CALENDAR', 'PHONE', 'CHART', 'PURCHASE', 'INVOICE', 'DELIVERY', 'SECURITY', 'SETTINGS', 'CONVERSATION'] as const satisfies ReadonlyArray<keyof typeof general>;

/** One of the first twelve, whose second variant is the first with other colours in the place of some. */
function pictureOfFirst({ ground, shapes, second }: FirstDrawing, variant: CourseDrawingVariant): CoursePicture {
  if (variant !== 'SECOND') return { ground, shapes: shapes() };
  const instead = (color: string): string => second.instead[color] ?? color;
  return { ground: second.ground, shapes: shapes().map((shape) => ({ ...shape, ...(shape.fill !== undefined && { fill: instead(shape.fill) }), ...(shape.stroke !== undefined && { stroke: instead(shape.stroke) }) })) };
}

/** A variant this version does not know is the first. */
export function pictureOfDrawing(drawing: CourseDrawing, variant: CourseDrawingVariant = 'FIRST'): CoursePicture {
  const all: Readonly<Record<CourseDrawing, Drawing | FirstDrawing>> = { ...general, ...construction, ...health, ...education, ...transport, ...commerce, ...industry, ...technology, ...finance };
  const drawn = all[drawing];
  if ('second' in drawn) return pictureOfFirst(drawn, variant);
  const colors = COLOR_FAMILIES[drawn.family]()[variant === 'SECOND' ? 1 : 0];
  return { ground: colors.ground, shapes: drawn.shapes(colors) };
}

/** The drawing of a course that nobody chose one for. It depends on the course alone, so it is the same everywhere and whatever is done to it or to the others: FNV-1a over its id. */
export function automaticDrawing(courseId: string): CourseDrawing {
  let hash = 0x811c9dc5;
  for (const character of courseId.toLowerCase()) hash = Math.imul(hash ^ character.charCodeAt(0), 0x01000193) >>> 0;
  return AUTOMATIC[hash % AUTOMATIC.length] ?? AUTOMATIC[0];
}

/** What is drawn of a course: the drawing that was chosen for it, or the automatic one. That is also what a course has while its uploaded image cannot be shown, or when it has a drawing this version does not know. */
export const drawingOfCourse = ({ id, image }: { readonly id: string; readonly image?: CourseImage | null | undefined }): CourseDrawing =>
  image?.kind === 'DRAWING' && COURSE_DRAWINGS.includes(image.drawing) ? image.drawing : automaticDrawing(id);

/** The picture of a course: what is drawn of it, in the variant that was chosen with it. */
export function pictureOfCourse(course: { readonly id: string; readonly image?: CourseImage | null | undefined }): CoursePicture {
  const drawing = drawingOfCourse(course);
  return pictureOfDrawing(drawing, course.image?.kind === 'DRAWING' && course.image.drawing === drawing ? course.image.variant : 'FIRST');
}
