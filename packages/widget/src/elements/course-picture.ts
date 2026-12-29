import { COURSE_PICTURE_SIZE, automaticDrawing, pictureOfDrawing } from '@tasuke/sdk';
import type { AcademyCourseSummary } from '@tasuke/sdk';
import { css, html, nothing, svg } from 'lit';
import type { TemplateResult } from 'lit';

const { width, height } = COURSE_PICTURE_SIZE;

export const coursePictureStyles = css`
  /* It fills the place it is given, cut evenly where that is not 16:9. */
  .course-picture {
    display: block;
    inline-size: 100%;
    block-size: 100%;
    min-block-size: 0;
  }
`;

/** The picture of a course (ADR-0182 §2), of which nothing is said: its title is beside it. */
export function renderCoursePicture({ id }: Pick<AcademyCourseSummary, 'id'>): TemplateResult {
  const { ground, shapes } = pictureOfDrawing(automaticDrawing(id));
  return html`<svg class="course-picture" viewBox="0 0 ${width} ${height}" preserveAspectRatio="xMidYMid slice" aria-hidden="true" focusable="false">
    <rect width=${width} height=${height} fill=${ground} />
    ${shapes.map(({ d, fill = 'none', stroke, width: line }) => svg`<path d=${d} fill=${fill} stroke=${stroke ?? nothing} stroke-width=${line ?? nothing} stroke-linecap="round" stroke-linejoin="round" />`)}
  </svg>`;
}
