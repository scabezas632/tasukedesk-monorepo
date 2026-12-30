import { Err, Ok } from '../../shared/kernel/result.js';
import type { Result } from '../../shared/kernel/result.js';
import { canonicalUuid } from '../../shared/kernel/uuid.js';

/**
 * ADR-0182 §3, ADR-0184: the drawings an editor chooses from. Only their names are here: `@tasuke/sdk` draws them, puts them in categories, and says which one a course without an image has.
 * A name that is stored never changes nor leaves the list.
 */
export const COURSE_DRAWINGS = [
  'TEAM', 'DOCUMENT', 'CALCULATION', 'CALENDAR', 'PHONE', 'CHART', 'PURCHASE', 'INVOICE', 'DELIVERY', 'SECURITY', 'SETTINGS', 'CONVERSATION',
  'CONSTRUCTION_CRANE', 'CONSTRUCTION_HARD_HAT', 'CONSTRUCTION_BRICKS', 'CONSTRUCTION_BLUEPRINT', 'CONSTRUCTION_EXCAVATOR', 'CONSTRUCTION_MIXER', 'CONSTRUCTION_TOOLS',
  'CONSTRUCTION_BUILDING', 'CONSTRUCTION_SCAFFOLD', 'CONSTRUCTION_CONE', 'CONSTRUCTION_TAPE', 'CONSTRUCTION_PAINT',
  'HEALTH_HEART', 'HEALTH_FIRST_AID', 'HEALTH_STETHOSCOPE', 'HEALTH_MEDICINE', 'HEALTH_VACCINE', 'HEALTH_TOOTH', 'HEALTH_HOSPITAL', 'HEALTH_AMBULANCE', 'HEALTH_MICROSCOPE',
  'HEALTH_THERMOMETER', 'HEALTH_RECORD', 'HEALTH_NUTRITION',
  'EDUCATION_GRADUATION', 'EDUCATION_BOOKS', 'EDUCATION_BLACKBOARD', 'EDUCATION_PENCIL', 'EDUCATION_BACKPACK', 'EDUCATION_GLOBE', 'EDUCATION_IDEA', 'EDUCATION_SCIENCE',
  'EDUCATION_DIPLOMA', 'EDUCATION_NOTEBOOK', 'EDUCATION_SCHOOL', 'EDUCATION_ART',
  'TRANSPORT_TRUCK', 'TRANSPORT_BUS', 'TRANSPORT_TRAIN', 'TRANSPORT_AIRPLANE', 'TRANSPORT_SHIP', 'TRANSPORT_CAR', 'TRANSPORT_BICYCLE', 'TRANSPORT_TRAFFIC_LIGHT',
  'TRANSPORT_ROUTE', 'TRANSPORT_CONTAINERS', 'TRANSPORT_ROAD', 'TRANSPORT_FUEL',
  'COMMERCE_SHOP', 'COMMERCE_BAG', 'COMMERCE_PRICE_TAG', 'COMMERCE_CASH_REGISTER', 'COMMERCE_GIFT', 'COMMERCE_BARCODE', 'COMMERCE_SHELF', 'COMMERCE_MEGAPHONE', 'COMMERCE_PARCEL',
  'COMMERCE_SUPPORT', 'COMMERCE_RATING', 'COMMERCE_ONLINE_STORE',
  'INDUSTRY_FACTORY', 'INDUSTRY_ROBOT_ARM', 'INDUSTRY_CONVEYOR', 'INDUSTRY_GAUGE', 'INDUSTRY_PIPES', 'INDUSTRY_WAREHOUSE', 'INDUSTRY_FORKLIFT', 'INDUSTRY_PROTECTION',
  'INDUSTRY_BARRELS', 'INDUSTRY_POWER', 'INDUSTRY_QUALITY', 'INDUSTRY_FASTENERS',
  'TECHNOLOGY_LAPTOP', 'TECHNOLOGY_SERVER', 'TECHNOLOGY_CLOUD', 'TECHNOLOGY_CODE', 'TECHNOLOGY_CHIP', 'TECHNOLOGY_NETWORK', 'TECHNOLOGY_DATABASE', 'TECHNOLOGY_ROBOT',
  'TECHNOLOGY_PASSWORD', 'TECHNOLOGY_PRINTER', 'TECHNOLOGY_APPS', 'TECHNOLOGY_CAMERA',
  'FINANCE_COINS', 'FINANCE_CARD', 'FINANCE_WALLET', 'FINANCE_SAFE', 'FINANCE_BANK', 'FINANCE_SAVINGS', 'FINANCE_GROWTH', 'FINANCE_BUDGET', 'FINANCE_BILLS', 'FINANCE_CONTRACT',
  'FINANCE_EXCHANGE', 'FINANCE_BALANCE',
] as const;
export type CourseDrawing = (typeof COURSE_DRAWINGS)[number];
/** ADR-0184: each drawing comes in two sets of colours. */
export const COURSE_DRAWING_VARIANTS = ['FIRST', 'SECOND'] as const;
export type CourseDrawingVariant = (typeof COURSE_DRAWING_VARIANTS)[number];

/** ADR-0182 §2: a drawing of the gallery, or an image of the product that somebody uploaded (`ArticleImage`). */
export type CourseImage = { readonly kind: 'DRAWING'; readonly drawing: CourseDrawing; readonly variant: CourseDrawingVariant } | { readonly kind: 'UPLOADED'; readonly imageId: string };

/** The uploaded one it names, if it is one. */
export const uploadedImageOf = (image: CourseImage | null): string | undefined => (image?.kind === 'UPLOADED' ? image.imageId : undefined);

/** What is asked for: a drawing that does not say its variant is in the first. */
export type AskedCourseImage = Exclude<CourseImage, { kind: 'DRAWING' }> | { readonly kind: 'DRAWING'; readonly drawing: CourseDrawing; readonly variant?: CourseDrawingVariant | undefined };

/** `Err` when it is neither a drawing there is, in a variant there is, nor the id of an image. */
export function parseCourseImage(image: AskedCourseImage | null): Result<CourseImage | null, 'INVALID'> {
  if (image === null) return Ok(null);
  if (image.kind === 'DRAWING') {
    const { drawing, variant = 'FIRST' } = image;
    return COURSE_DRAWINGS.includes(drawing) && COURSE_DRAWING_VARIANTS.includes(variant) ? Ok({ kind: 'DRAWING', drawing, variant }) : Err('INVALID');
  }
  const imageId = canonicalUuid(image.imageId);
  return imageId === undefined ? Err('INVALID') : Ok({ kind: 'UPLOADED', imageId });
}

export function sameCourseImage(a: CourseImage | null, b: CourseImage | null): boolean {
  if (a?.kind === 'DRAWING') return b?.kind === 'DRAWING' && a.drawing === b.drawing && a.variant === b.variant;
  return uploadedImageOf(a) === uploadedImageOf(b) && a?.kind === b?.kind;
}
