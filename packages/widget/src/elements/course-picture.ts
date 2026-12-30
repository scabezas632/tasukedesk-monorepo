import { COURSE_PICTURE_SIZE, drawingOfCourse, pictureOfDrawing } from '@tasuke/sdk';
import type { AcademyCourseSummary } from '@tasuke/sdk';
import { css, html, nothing, svg } from 'lit';
import type { TemplateResult } from 'lit';
import type { AcademyHost } from './academy-courses.js';

const { width, height } = COURSE_PICTURE_SIZE;

export const coursePictureStyles = css`
  /* It fills the place it is given, cut evenly where that is not 16:9, as an uploaded one may not be. */
  .course-picture {
    display: block;
    inline-size: 100%;
    block-size: 100%;
    min-block-size: 0;
    aspect-ratio: 16 / 9;
    object-fit: cover;
  }
`;

/** The picture of a course (ADR-0182 §2), of which nothing is said: its title is beside it. The place of an uploaded one stays plain until it arrives. */
export function renderCoursePicture(host: Pick<AcademyHost, 'courseImages'>, course: Pick<AcademyCourseSummary, 'id' | 'image'>): TemplateResult {
  const uploaded = host.courseImages.of(course);
  if (uploaded) return html`<img class="course-picture" src=${uploaded} alt="" />`;
  const { ground, shapes } = pictureOfDrawing(drawingOfCourse(course));
  return html`<svg class="course-picture" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <rect width=${width} height=${height} fill=${ground} />
    ${uploaded === undefined ? nothing : shapes.map(({ d, fill = 'none', stroke, width: line }) => svg`<path d=${d} fill=${fill} stroke=${stroke ?? nothing} stroke-width=${line ?? nothing} stroke-linecap="round" stroke-linejoin="round" />`)}
  </svg>`;
}
