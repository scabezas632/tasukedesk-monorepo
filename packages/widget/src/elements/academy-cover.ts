import type { Academy, AcademyCourse, AcademyCourseSummary, CustomerExam } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { renderFinishedDay, sayCourseSteps, sayOnwards } from './academy-course-page.js';
import { renderFinished } from './academy-home.js';
import type { HomeWays } from './academy-home.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { ROOMY, WIDE } from './academy-menu.js';
import type { MenuPage } from './academy-menu.js';
import { aboutCourse, isStarted, nextOf, renderAudience, renderLanguage, renderProgress, sizeOfCourse, withTitle } from './academy-courses.js';
import type { AcademyHost, Words } from './academy-courses.js';
import { sayTerms } from './academy-exam-page.js';
import { renderTopicCards } from './academy-topic-cards.js';
import type { TopicCardWays } from './academy-topic-cards.js';
import type { ExamTaker, OpenExam } from './academy-exam.js';
import { coursePictureStyles, renderCoursePicture } from './course-picture.js';
import { award, back as goBack, check, chevron, more } from './icons.js';

/** ADR-0176 §3, ADR-0186: the academy as the whole page of a portal. The brand and the menu go over every page, and under them what the page is, in the same colour. */
export const COVER = 'cover';

/** How many other courses the home offers; «Cursos» has them all. */
const OTHERS_SHOWN = 3;

export const coverStyles = css`
  ${coursePictureStyles}
  .cover {
    --_cover-side: clamp(1.25rem, 10cqi - 1.4rem, 4rem);
    container: portal / inline-size;
    display: flex;
    flex-direction: column;
    min-block-size: 100dvh;
    background: var(--_surface);
  }
  .cover-top {
    position: relative;
    z-index: 3;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0 var(--_space-3);
    padding: var(--_space-1) var(--_cover-side);
    background: var(--_header-bg);
    color: var(--_header-ink);
  }
  /* Over a page that starts in another colour. */
  .cover:not(.joined) > .cover-top {
    box-shadow: inset 0 -1px 0 color-mix(in srgb, var(--_header-ink) 14%, var(--_header-bg));
  }
  .cover-top :focus-visible {
    outline-color: var(--_header-ink);
  }
  .cover-brand {
    min-width: 0;
  }
  .cover-brand slot {
    display: block;
    min-width: 0;
  }
  /* The way home lies over the brand, whatever the page put there: its heading stays one. */
  .cover-home {
    position: relative;
    display: flex;
    align-items: center;
    min-width: 0;
    min-height: var(--_tap);
  }
  .cover-home > button {
    position: absolute;
    inset: 0 calc(-1 * var(--_space-1));
    border: 0;
    border-radius: var(--_radius-sm);
    background: none;
    cursor: pointer;
  }
  .cover-home ::slotted(a) {
    position: relative;
    z-index: 1;
  }
  .cover-options {
    position: relative;
    flex: none;
    margin-inline-end: calc(-1 * var(--_space-2));
  }
  .options-button {
    display: grid;
    place-items: center;
    min-width: var(--_tap);
    min-height: var(--_tap);
    padding: 0;
    border: 0;
    border-radius: var(--_radius-control);
    background: none;
    cursor: pointer;
  }
  .options-button:is(:hover, [aria-expanded='true']) {
    background: var(--_header-hover);
  }
  .options-button svg {
    width: 1.5rem;
    height: 1.5rem;
  }
  /* Over the page, and pushes nothing. */
  .options-card {
    position: absolute;
    inset: calc(100% + var(--_space-1)) 0 auto auto;
    display: grid;
    gap: var(--_space-2);
    box-sizing: border-box;
    width: max-content;
    min-width: 15rem;
    max-width: calc(100cqi - 2 * var(--_cover-side));
    padding: var(--_space-3);
    border: 1px solid color-mix(in srgb, var(--_ink) 35%, var(--_surface));
    border-radius: var(--_radius-card);
    background: var(--_surface);
    color: var(--_ink);
    box-shadow: var(--_elevation-raised);
  }
  .options-card[hidden] {
    display: none;
  }
  .options-card :focus-visible {
    outline-color: currentColor;
  }
  .options-card .text-size {
    justify-content: space-between;
  }
  .options-name {
    margin: 0;
    font-size: 0.875rem;
    font-weight: 700;
  }
  .options-card ::slotted(*) {
    padding-block-start: var(--_space-2);
    border-block-start: 1px solid color-mix(in srgb, var(--_ink) 20%, var(--_surface));
  }
  .cover-nav ul {
    display: flex;
    flex-flow: row wrap;
    gap: 0 1.75rem;
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .cover-item {
    display: flex;
    align-items: center;
    gap: var(--_space-2);
    min-width: var(--_tap);
    min-height: var(--_tap);
    padding: 0;
    border: 0;
    background: none;
    font-size: 1rem;
    font-weight: 500;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .cover-item:not([aria-current]):hover span {
    text-decoration: underline;
    text-underline-offset: 0.35em;
  }
  .cover-item[aria-current] {
    font-weight: 700;
    box-shadow: inset 0 -3px 0 currentColor;
  }
  .cover-item svg,
  .cover-item .menu-count {
    display: none;
  }
  .cover-page {
    /* The sections of a page are told apart by their ground, and the cards by a line that is seen on it: darker than in the panel of the widget, whose ground is small and has a header over it. */
    --_ground: color-mix(in srgb, var(--_ink) 12%, var(--_surface));
    --_card-edge: color-mix(in srgb, var(--_ink) 35%, var(--_surface));
    --_elevation-flat: 0 0 0 1px var(--_card-edge);
    --_bone: color-mix(in srgb, var(--_ink) 24%, var(--_surface));
    container: academy / inline-size;
    display: flex;
    flex: 1 0 auto;
    flex-direction: column;
    min-width: 0;
    background: var(--_ground);
  }
  .cover-page > * {
    /* Its lines are no longer than 82rem, in the middle of a wide window. */
    --_page-side: max(clamp(1.25rem, 10cqi - 1.4rem, 4rem), (100cqi - 82rem) / 2);
    flex: 1 0 auto;
  }
  .cover-page > .reading-page {
    --_page-side: clamp(1.25rem, 10cqi - 1.4rem, 4rem);
    background: var(--_surface);
  }
  /* Whether it helped is a section of its own, and what goes on is the foot of the window: both from edge to edge. */
  .cover-page .read-foot {
    display: contents;
  }
  .cover-page .read-foot .question {
    margin: 0;
    padding: var(--_space-4) var(--_page-side);
    border-block-start: 1px solid var(--_card-edge);
    border-radius: 0;
    background: var(--_ground);
    box-shadow: none;
  }
  .cover-page .question-actions .secondary {
    background: var(--_surface);
  }
  .cover-page .read-actions {
    position: sticky;
    flex: none;
    inset-block-end: 0;
    padding: var(--_space-3) var(--_page-side) max(var(--_space-3), env(safe-area-inset-bottom, 0px));
    border-block-start: 2px solid var(--_ink);
    border-radius: 0;
    background: var(--_surface);
    box-shadow: none;
  }
  .cover-page > .exam-page {
    display: flex;
  }
  .cover-page .view.article-view.exam-view {
    max-width: none;
    padding: clamp(1.25rem, 5cqi, 3rem) var(--_page-side);
  }
  .cover-page .view.article-view.exam-view:has(.exam-form) {
    padding-block-end: 0;
  }
  .cover-page .exam-line span:not([class='current'], [class='answered']) {
    background: var(--_bone);
  }
  .cover-page .exam-moves {
    inset-block-end: 0;
    margin-inline: calc(-1 * var(--_page-side));
    padding: var(--_space-3) var(--_page-side) max(var(--_space-3), env(safe-area-inset-bottom, 0px));
    border-block-start: 2px solid var(--_ink);
    border-radius: 0;
    background: var(--_surface);
    box-shadow: none;
  }
  .cover-page > .page {
    display: flex;
    flex-direction: column;
    gap: 0;
  }
  .cover-page > .view,
  .cover-page .view.article-view.reading {
    width: 100%;
    max-width: none;
    margin: 0;
    padding: clamp(1.25rem, 5cqi, 3rem) var(--_page-side);
  }
  .cover-page > .walk-view {
    align-content: start;
    gap: var(--_space-5);
  }
  /* What the page is, and its search. */
  .cover-head {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1.25rem;
    padding: clamp(1.25rem, 5cqi, 2.5rem) var(--_page-side);
    border-block-end: 1px solid var(--_card-edge);
    background: var(--_surface);
  }
  .cover-head.band {
    padding: var(--_space-4) var(--_page-side) clamp(1.5rem, 4cqi, 3rem);
    border: 0;
    background: var(--_header-bg);
  }
  .cover-main {
    container: page / inline-size;
    flex: 1 0 auto;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 2.25rem;
    padding: clamp(1.25rem, 4cqi, 2.25rem) var(--_page-side) clamp(2rem, 5cqi, 3rem);
  }
  /* The question of the home and its answer, and beside them the course to go on with. */
  .cover-page .home-band {
    gap: 1.25rem;
    padding-block-start: var(--_space-5);
  }
  .home-band.waiting {
    min-block-size: 14rem;
  }
  .home-band .search {
    color: var(--_ink);
  }
  .your-course {
    --_highlight: var(--_product-highlight, var(--_ink));
    --_on-highlight: var(--_product-highlight-ink, var(--_surface));
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-3);
    padding: 1.375rem;
    border-radius: var(--_radius-card);
    background: var(--_surface);
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--_header-ink) 14%, var(--_header-bg));
    color: var(--_ink);
  }
  .band .your-course :focus-visible {
    outline-color: var(--_ink);
  }
  /* With the largest text on a small phone the name goes under the picture: beside it, its words would be cut. */
  .your-course-about {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-3) var(--_space-4);
  }
  .your-course-about > :last-child {
    flex: 1 1 8em;
    min-width: 0;
  }
  .your-course .course-picture {
    flex: none;
    width: 8.25rem;
    height: auto;
    aspect-ratio: 3 / 2;
    border-radius: var(--_radius-control);
  }
  .your-course-is {
    color: var(--_muted);
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .cover-course {
    min-height: var(--_tap);
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font-family: var(--_font-heading);
    font-size: 1.375rem;
    font-weight: 800;
    line-height: 1.15;
    letter-spacing: -0.02em;
    text-align: start;
    text-wrap: balance;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .cover-course:hover {
    text-decoration: underline;
    text-decoration-thickness: 2px;
    text-underline-offset: 0.18em;
  }
  .band .your-course progress,
  .band .your-course progress::-webkit-progress-bar {
    background: var(--_bone);
  }
  .band .your-course progress::-webkit-progress-value {
    background: var(--_ink);
  }
  .band .your-course progress::-moz-progress-bar {
    background: var(--_ink);
  }
  .band .your-course .action {
    justify-content: center;
    margin-block-start: var(--_space-1);
  }
  .cover-page .stage:not(:last-child)::after {
    background: var(--_card-edge);
  }
  /* What is done has the ink, and what comes next its edge. */
  .cover-page .done > .stage-mark {
    border-color: var(--_ink);
    background: var(--_ink);
    color: var(--_surface);
  }
  /* The step they are in, as in the cover: the highlight of the brand, with an edge that tells it from the ground. */
  .cover-page .stage[aria-current] > .stage-mark {
    background: var(--_product-highlight, var(--_ink));
    color: var(--_product-highlight-ink, var(--_card));
  }
  .cover-page .step-open {
    gap: var(--_space-2);
    padding: var(--_space-5);
    box-shadow: 0 0 0 2px var(--_ink);
  }
  /* The next course of a path has its picture over its words, or beside them where there is room. */
  .pictured {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    overflow: hidden;
    box-shadow: 0 0 0 2px var(--_ink);
  }
  .cover-page .pictured .step-open {
    align-content: center;
    box-shadow: none;
  }
  .cover-page .step-open :is(h3, h4) {
    font-size: 1.5rem;
    letter-spacing: -0.02em;
  }
  .cover-page .step-open progress {
    flex: 1 1 100%;
    block-size: 0.625rem;
    margin-block-end: var(--_space-1);
  }
  .cover-page .step-open .progress {
    color: var(--_ink);
  }
  /* A stop of a path that is not the next one: its picture, and beside it what the course is about, under its title. */
  .walk .stop {
    display: grid;
    grid-template-columns: 4.5rem minmax(0, 1fr);
    align-items: stretch;
    gap: 0;
    padding: 0;
    overflow: hidden;
  }
  .stop .course-words {
    display: flex;
    flex-wrap: wrap;
    align-content: center;
    gap: 0 var(--_space-3);
  }
  .stop :is(.article-title, .article-summary) {
    flex: 1 1 100%;
  }
  .stop .article-summary {
    font-size: 0.9375rem;
  }
  .stop :is(.article-title, .progress) {
    color: var(--_ink);
  }
  .stop .article-title {
    font-size: 1.0625rem;
  }
  @container academy (width >= 40rem) {
    .walk .stop {
      grid-template-columns: 11rem minmax(0, 1fr);
    }
    .pictured {
      grid-template-columns: 36% minmax(0, 1fr);
    }
  }
  .walk .path-end {
    min-height: 4.5rem;
    background: var(--_lead);
    box-shadow: none;
    color: var(--_on-lead);
  }
  .walk .path-end :is(.article-title, .row-about) {
    color: inherit;
  }
  .walk button.path-end:hover {
    background: color-mix(in srgb, var(--_lead) 86%, var(--_on-lead));
  }
  /* On the ground a link is of the ink: the accent of a product may be too light for it. */
  .cover-page :is(.crumb, .home-title .quiet, .home-part > .quiet):not(.reading-page *) {
    color: var(--_ink);
  }
  .cover-page .cover-head .head h2,
  .cover-page .view.article-view.reading h2 {
    font-size: 1.875rem;
    line-height: 1.08;
    letter-spacing: -0.035em;
  }
  /* How long it takes is over the title of what is read, and at the end of its line over a video, which starts sooner. */
  .article-heading {
    display: flex;
    flex-direction: column-reverse;
    gap: var(--_space-2);
  }
  .article-heading .length {
    display: flex;
    align-items: center;
    gap: var(--_space-1);
    font-size: 0.9375rem;
    font-weight: 600;
  }
  .article-heading .length svg {
    flex: none;
    width: 1.125rem;
    height: 1.125rem;
  }
  .with-video .article-heading {
    flex-flow: row wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--_space-1) var(--_space-5);
  }
  .cover-page .search input {
    min-height: 3.75rem;
    border: 2px solid var(--_ink);
    font-size: 1.125rem;
  }
  /* The article is the page: no card around it, and its lines no longer than they can be followed. */
  .cover-page .reading-main > article.card {
    --_sheet: 0rem;
    border: 0;
    border-radius: 0;
    background: none;
    box-shadow: none;
  }
  .cover-page .reading-main > :is(.updated, .closing, .completion),
  .cover-page article.card > :not(.article-lead, .article-video, .article-body) {
    max-width: 46rem;
  }
  .cover-page .with-video article.card > .article-heading {
    max-width: none;
  }
  @container ${WIDE} {
    .cover-page .cover-head .head h2 {
      font-size: 3rem;
    }
    .cover-page .view.article-view.reading:not(.with-video) h2 {
      font-size: 2.5rem;
    }
    .cover-page .view.article-view.with-video {
      padding-block-start: var(--_space-4);
    }
  }
  .cover-page .home-part h3 {
    font-size: 1.25rem;
    letter-spacing: -0.015em;
  }
  .home-title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0 var(--_space-4);
  }
  .home-title .quiet {
    padding-inline: 0;
  }
  /* A card for each topic, at every width. */
  .cover-page .topics {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(9.5em, 100%), 1fr));
    gap: var(--_space-3);
    background: none;
    box-shadow: none;
  }
  .cover-page .topics li,
  .cover-page .topics li:is(:first-child, :last-child, :only-child) {
    display: grid;
    border: 0;
    border-radius: var(--_radius-card);
    background: var(--_card);
    box-shadow: var(--_elevation-flat);
  }
  .cover-page .topics .row {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 0;
    min-height: 4rem;
    padding: var(--_space-3) var(--_space-4);
  }
  .cover-page .topics .row > svg {
    display: none;
  }
  .cover-page :is(.topics, .course-cards) .article-title {
    color: var(--_ink);
    font-weight: 700;
  }
  .course-cards {
    display: grid;
    /* Three in a row at most, which is how many there are. */
    grid-template-columns: repeat(auto-fill, minmax(min(100%, max(15em, (100% - 2 * var(--_space-4)) / 3)), 1fr));
    gap: var(--_space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .course-cards.wide {
    grid-template-columns: minmax(0, 1fr);
  }
  .course-cards li {
    display: grid;
  }
  .course-groups {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 2.25rem;
  }
  /* Its picture over its words. */
  .course-card-button {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto 1fr;
    padding: 0;
    border: 0;
    overflow: hidden;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .course-words {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: auto 1fr auto;
    gap: var(--_space-1);
    padding: var(--_space-4);
  }
  .course-card-button:hover {
    background: var(--_hover);
  }
  .course-card-button .article-title {
    font-size: 1.0625rem;
    line-height: 1.3;
  }
  .course-card-button .article-summary {
    align-self: start;
    font-size: 0.9375rem;
  }
  .course-card-button .row-about {
    flex-wrap: wrap;
    gap: 0 var(--_space-3);
    margin-block-start: var(--_space-2);
    color: var(--_ink);
    font-weight: 600;
  }
  .course-card-button .audience {
    font-size: 0.875rem;
  }
  .course-words:has(.audience) {
    grid-template-rows: auto auto 1fr auto;
  }
  .course-card-button .progress {
    align-self: end;
    margin-block-start: var(--_space-2);
    color: var(--_ink);
  }
  .course-cards.wide .course-words {
    grid-template-rows: none;
    align-content: center;
    padding: var(--_space-5);
  }
  .course-cards.wide .article-title {
    font-size: 1.3125rem;
    letter-spacing: -0.015em;
  }
  /* The bar has the whole line, and its words go under it. */
  .course-cards.wide progress {
    flex: 1 1 100%;
    block-size: 0.625rem;
    margin-block-end: var(--_space-1);
  }
  .cover-page :is(.course-cards, .step-open) progress,
  .cover-page :is(.course-cards, .step-open) progress::-webkit-progress-bar {
    background: var(--_bone);
  }
  .cover-page :is(.course-cards, .step-open) progress::-webkit-progress-value {
    background: var(--_ink);
  }
  .cover-page :is(.course-cards, .step-open) progress::-moz-progress-bar {
    background: var(--_ink);
  }
  @container page (width >= 34rem) {
    .course-cards.wide .course-card-button {
      grid-template-columns: minmax(0, min(38%, 20.75rem)) minmax(0, 1fr);
      grid-template-rows: none;
    }
    .cover-page .topics {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .cover-page .topics .row {
      grid-template-columns: minmax(0, 1fr) auto;
      column-gap: var(--_space-3);
    }
    .cover-page .topics .row > svg {
      display: block;
      color: var(--_ink);
    }
  }
  @container page (width < 34rem) {
    .course-card-button .article-summary {
      display: none;
    }
  }
  /* The end of a course: its certificate beside what it says. */
  .band .finish-about {
    justify-items: start;
    gap: var(--_space-4);
  }
  .finish-about p {
    max-width: 30rem;
    font-size: 1.0625rem;
  }
  .finish-sheet {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-self: center;
    max-width: 23.75rem;
    cursor: pointer;
  }
  .finish-path {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-3) var(--_space-4);
    font-weight: 600;
  }
  @container academy (width >= 44rem) {
    .cover-finish:has(.finish-sheet) {
      grid-template-columns: minmax(0, 1fr) minmax(0, 23.75rem);
      align-items: center;
      gap: 2.5rem;
    }
    .cover-finish h2 {
      font-size: 2.75rem;
    }
  }
  /* The foot closes the page, edge to edge. */
  .cover-page > .cover-foot {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: var(--_space-1) var(--_space-5);
    padding: var(--_space-4) var(--_page-side);
    background: var(--_lead);
    color: var(--_on-lead);
    font-size: 0.9375rem;
  }
  .cover-foot .note {
    flex: 1 1 18rem;
    max-width: 34rem;
    color: inherit;
    font-size: inherit;
  }
  @container ${ROOMY} {
    .cover-top {
      gap: 0 2.5rem;
      min-block-size: 4.5rem;
      padding-block: var(--_space-2);
    }
    .cover-nav {
      flex: 1;
    }
    /* The two of the left stay together in the middle of the height of the card. */
    .cover-head.home-band {
      grid-template: 1fr auto auto 1fr / minmax(0, 7fr) minmax(0, 5fr);
      gap: 0 4rem;
      padding-block-start: 2.25rem;
    }
    .home-band > .head {
      grid-area: 2 / 1;
    }
    .home-band > .search {
      grid-area: 3 / 1;
      margin-block-start: 1.25rem;
    }
    .home-band > :is(.your-course, .cover-own) {
      grid-area: 1 / 2 / -1 / 3;
      align-self: center;
    }
    .cover-page .home-band.home-band .head h2 {
      font-size: 3.25rem;
    }
  }
  /* The questions of an exam are over the one on screen where there is room; where there is not, the page of the exam has what it needs. */
  .cover > .cover-exam {
    display: none;
  }
  @container ${ROOMY} {
    .cover > .cover-exam {
      --_page-side: max(clamp(1.25rem, 10cqi - 1.4rem, 4rem), (100cqi - 82rem) / 2);
      display: grid;
      gap: var(--_space-3);
      padding-block-end: 1.75rem;
    }
    .cover-back {
      display: inline-flex;
      align-items: center;
      justify-self: start;
      gap: var(--_space-1);
      min-height: var(--_tap);
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      font-weight: 600;
      text-align: start;
      overflow-wrap: anywhere;
      cursor: pointer;
    }
    .cover-back span {
      text-decoration: underline;
      text-underline-offset: 0.25em;
    }
    .cover-exam-title {
      font-family: var(--_font-heading);
      font-size: 2.25rem;
      font-weight: 800;
      line-height: 1.1;
      letter-spacing: -0.03em;
    }
    .exam-places {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: var(--_space-2);
      margin-block-start: var(--_space-2);
    }
    .exam-places :is(ol, ul) {
      display: flex;
      flex-wrap: wrap;
      gap: var(--_space-2);
      margin: 0;
      padding: 0;
      list-style: none;
    }
    .cover-step {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      min-width: var(--_tap);
      min-height: var(--_tap);
      padding: 0 var(--_space-3);
      border: 2px solid color-mix(in srgb, var(--_header-ink) 70%, var(--_header-bg));
      border-radius: calc(var(--_tap) / 2);
      background: none;
      color: inherit;
      font-size: 1rem;
      font-weight: 700;
      cursor: pointer;
    }
    .cover-step:hover {
      background: var(--_header-hover);
    }
    .cover-step svg {
      width: 1.125rem;
      height: 1.125rem;
    }
    .cover-exam .passed > .cover-step {
      border-color: transparent;
      background: var(--_band-soft);
    }
    .cover-exam [aria-current] > .cover-step {
      border-color: var(--_highlight);
      background: var(--_highlight);
      color: var(--_on-highlight);
    }
    .cover-page .view.article-view.exam-view:has(.exam-form) {
      gap: 0;
      padding: 0;
    }
    .cover-page .exam-view:has(.exam-form) > :is(.crumbs, .language-mark, .exam-news:empty),
    .cover-page .exam-steps {
      display: none;
    }
    .cover-page .exam-view:has(.exam-form) > .exam-news {
      padding: var(--_space-4) var(--_page-side);
      background: var(--_surface);
    }
    .cover-page .exam-form {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: stretch;
      gap: 0;
    }
    .cover-page .exam-sheet {
      display: contents;
    }
    /* Which one it is goes over the question; how many are answered, in the band. */
    .cover-page .exam-top {
      display: block;
      padding: 2.25rem var(--_page-side) 0;
    }
    .cover-page .exam-place {
      font-size: 1.0625rem;
      font-weight: 700;
    }
    .cover-page .exam-line {
      display: none;
    }
    .cover-page .exam-form h3 {
      margin: var(--_space-2) var(--_page-side) 1.25rem;
      font-size: 2rem;
      line-height: 1.2;
      letter-spacing: -0.03em;
      text-wrap: balance;
    }
    .cover-page :is(.exam-question, .exam-answers) {
      max-width: 56rem;
      margin-inline: var(--_page-side);
    }
    .cover-page .exam-option {
      min-height: 4.5rem;
      padding: calc((4.5rem - 1.5em) / 2 - 2px) 1.375rem;
      border-width: 2px;
      font-size: 1.1875rem;
    }
    .cover-page .exam-moves {
      position: static;
      order: 0;
      justify-content: space-between;
      box-sizing: border-box;
      width: 100%;
      max-width: calc(56rem + 2 * var(--_page-side));
      margin: auto 0 0;
      padding: 2rem var(--_page-side);
      border: 0;
      background: none;
    }
    .cover-page .exam-moves button {
      flex: none;
      width: auto;
      min-height: 3rem;
    }
    .cover-page .exam-moves .action {
      margin-inline-start: auto;
    }
    .cover-page .exam-moves svg {
      display: block;
    }
    .cover-page .exam-side {
      position: static;
      display: block;
      padding: var(--_space-4) var(--_page-side);
      background: var(--_lead);
      color: var(--_on-lead);
    }
    .cover-page .exam-note {
      display: block;
      color: inherit;
      font-size: 0.9375rem;
    }
  }
`;

/** What the home does with the course to go on with. */
export interface CoverWays {
  readonly goOn: (origin: Element) => void;
  readonly see: (origin: Element) => void;
}

/**
 * The course the customer goes on with, beside the question of the home (ADR-0186): its picture, its name, which leads to its page, how far they are, what comes next and the one button that goes on.
 * Parts `cover`, `cover-course`, `cover-progress`, `cover-next` and `next-step-button`.
 */
export function renderCoverCourse(host: AcademyHost, course: AcademyCourse, { goOn, see }: CoverWays): TemplateResult {
  const next = nextOf(course.articles, -1);
  const onwards = sayOnwards(host, course);
  const steps = isStarted(course) ? sayCourseSteps(host, course) : undefined;
  return html`<section class="your-course" part="cover" aria-label=${course.title}>
    <div class="your-course-about">
      ${renderCoursePicture(host, course)}
      <div>
        <p class="your-course-is">${host.t('academy.yourCourse')}</p>
        <button type="button" class="cover-course" part="cover-course" lang=${course.language} @click=${(event: Event) => see(event.currentTarget as Element)}>${course.title}</button>
      </div>
    </div>
    ${steps === undefined
      ? html`<p part="cover-progress">${sizeOfCourse(host, { ...course, articleCount: course.articles.length })}</p>`
      : html`<progress part="progress" aria-hidden="true" value=${steps.done} max=${steps.count}></progress>
          <p><strong part="cover-progress">${steps.words}</strong>${next === undefined ? nothing : html`. <span part="cover-next">${withTitle(host, 'academy.nextStepIs', 'title', next.title, next.language)}</span>`}</p>`}
    ${onwards === undefined ? nothing : html`<button type="button" class="action" part="next-step-button" @click=${(event: Event) => goOn(event.currentTarget as Element)}>${onwards}${chevron('')}</button>`}
  </section>`;
}

/**
 * The questions of the exam on screen, over it (ADR-0170 §6): what it takes, whether each one was answered, and what sends it. Where the page is narrow the exam has its own. Parts `cover`,
 * `cover-back`, `cover-progress`, `cover-steps` and `cover-step`.
 */
export function renderCoverExam(host: AcademyHost, taker: ExamTaker, open: OpenExam, exam: CustomerExam, back: () => void): TemplateResult {
  const { questions } = exam;
  const { at, title, language, sending } = open;
  const row = (place: number, name: TemplateResult, answered: boolean): TemplateResult =>
    html`<li class=${answered && place !== at ? 'passed' : ''} aria-current=${place === at ? 'step' : nothing}>
      <button type="button" class="cover-step" part="cover-step" aria-disabled=${sending ? 'true' : 'false'} @click=${() => taker.goTo(place)}>${name}</button>
    </li>`;
  return html`<section class="band cover-exam" part="cover" aria-label=${`${host.t('academy.examOf')} ${title}`}>
    <button type="button" class="cover-back" part="cover-back" @click=${back}>${goBack('')}<span lang=${language ?? nothing}>${title}</span></button>
    <p class="cover-exam-title">${host.t('academy.exam')}</p>
    <p part="cover-progress">${sayTerms(host, exam)}</p>
    <div class="exam-places">
      <ol part="cover-steps">
        ${questions.map(({ id }, index) => {
          const answered = taker.chosenIn(id).length > 0;
          return row(
            index,
            html`<span aria-hidden="true">${answered && index !== at ? check('') : index + 1}</span>
              <span class="visually-hidden">${host.t('academy.questionNumber', { place: String(index + 1) })} ${host.t(answered ? 'academy.answered' : 'academy.notAnswered')}</span>`,
            answered,
          );
        })}
      </ol>
      <ul>
        ${row(questions.length, html`${host.t('academy.checkAndSend')}`, false)}
      </ul>
    </div>
  </section>`;
}

/** Without a course to go on with its place is of the page around the academy, which knows how it welcomes. */
export const renderCoverSlot = (): TemplateResult => html`<div class="cover-own" part="cover"><slot name="cover"></slot></div>`;

/** What the brand of the page is told: the name of the academy, whether there is one, and the way to the home. */
export interface CoverBrand {
  readonly name: string;
  readonly isThere: boolean;
  readonly home: () => void;
  readonly changed: () => void;
}

/** The brand, which leads to the home. Parts `cover-brand` and `cover-home`. */
export const renderCoverBrand = (host: AcademyHost, { name, isThere, home, changed }: CoverBrand): TemplateResult =>
  html`<div class="cover-brand" part="cover-brand">
    <div class="cover-home">
      <slot name="brand" @slotchange=${changed}></slot>
      ${isThere ? html`<button type="button" part="cover-home" aria-label=${host.t('academy.goHome', { name })} @click=${home}></button>` : nothing}
    </div>
  </div>`;

/** The pages of the academy, which are at the foot where there is no room (ADR-0186). Parts `menu` and `menu-item`. */
export const renderCoverMenu = (name: string, pages: readonly MenuPage[]): TemplateResult =>
  html`<nav class="cover-nav" part="menu" aria-label=${name}>
    <ul>
      ${pages.map(
        ({ name: page, count, current, within = false, part, go }) =>
          html`<li>
            <button type="button" class="cover-item" part=${part === undefined ? 'menu-item' : `menu-item ${part}`} aria-current=${current ? 'page' : within ? 'true' : nothing} @click=${go}>
              <span>${page}</span>${count === undefined ? nothing : html` <span class="menu-count">${count}</span>`}
            </button>
          </li>`,
      )}
    </ul>
  </nav>`;

/** Whether something happened in «Opciones», what the page around puts there too. */
export const isInOptions = (event: Event): boolean => event.composedPath().some((one) => one instanceof Element && one.classList.contains('cover-options'));

/** At the corner of the header, folded: the size of the text and what the page around puts there. Parts `menu-button` and `options`. */
export const renderCoverOptions = (host: AcademyHost, open: boolean, toggle: () => void, textSize: TemplateResult): TemplateResult =>
  html`<div class="cover-options">
    <button type="button" class="options-button" part="menu-button" aria-expanded=${open ? 'true' : 'false'} aria-controls="options" @click=${toggle}>${more('')}<span class="visually-hidden">${host.t('academy.options')}</span></button>
    <div id="options" class="options-card" part="options" ?hidden=${!open}>
      <p class="options-name" aria-hidden="true">${host.t('textSize.name')}</p>
      ${textSize}
      <slot name="actions"></slot>
    </div>
  </div>`;

/** What a card says of its course: as a search found it, and at its end what pressing it does. */
interface CardWords {
  readonly title: Words;
  readonly description: Words;
  readonly end: TemplateResult | typeof nothing;
}

/** A course to open, as a card. */
export const renderCourseCard = (
  host: AcademyHost,
  course: AcademyCourseSummary,
  named: string,
  see: (course: AcademyCourseSummary, origin: Element) => void,
  { title, description, end }: CardWords = { title: course.title, description: course.description, end: nothing },
): TemplateResult =>
  html`<li>
    <button type="button" class="card course-card-button" part=${named} data-course=${course.id} @click=${(event: Event) => see(course, event.currentTarget as Element)}>
      ${renderCoursePicture(host, course)}
      <span class="course-words">
        <span class="article-title" lang=${course.language}>${title}</span> <span class="article-summary" lang=${course.language}>${description}</span>
        <span class="row-about">${aboutCourse(host, course)} ${course.givesCertificate ? html`<span class="gives">${award('')}${host.t('academy.withCertificate')}</span>` : nothing} ${renderLanguage(host, course.language)}</span>
      </span>
      ${end}
    </button>
  </li>`;

/** One of «Cursos», with who it is for: a wide one has the bar of how far they are, and a finished one its day. */
const renderListedCourse = (host: AcademyHost, course: AcademyCourseSummary, isWide: boolean, see: (course: AcademyCourseSummary, origin: Element) => void): TemplateResult =>
  html`<li>
    <button type="button" class="card course-card-button" part="course-button" data-course=${course.id} @click=${(event: Event) => see(course, event.currentTarget as Element)}>
      ${renderCoursePicture(host, course)}
      <span class="course-words">
        <span class="article-title" lang=${course.language}>${course.title}</span> <span class="article-summary" lang=${course.language}>${course.description}</span> ${renderAudience(course)}
        <span class=${isWide ? 'progress' : 'progress row-about'}>${renderProgress(host, course)} ${renderLanguage(host, course.language)}</span>
      </span>
    </button>
  </li>`;

/** «Cursos» in a portal: the ones they are in the middle of, the ones to begin and the finished ones, a card for each. Parts `courses`, `course-button`, `course-audience` and `progress`. */
export function renderCoverCourses(host: AcademyHost, courses: Academy['courses'], see: (course: AcademyCourseSummary, origin: Element) => void): TemplateResult {
  const [finished, pending] = [courses.filter(({ finishedAt }) => finishedAt !== null), courses.filter(({ finishedAt }) => finishedAt === null)];
  const groups: ReadonlyArray<{ readonly id: string; readonly title: AcademyKey; readonly items: Academy['courses']; readonly isWide?: boolean }> = [
    { id: 'started', title: 'academy.coursesStarted', items: pending.filter(isStarted), isWide: true },
    { id: 'to-start', title: 'academy.coursesToStart', items: pending.filter((course) => !isStarted(course)) },
    { id: 'finished', title: 'academy.finishedCourses', items: finished },
  ];
  return html`<div class="course-groups" part="courses">
    ${groups
      .filter(({ items }) => items.length > 0)
      .map(
        ({ id, title, items, isWide = false }) =>
          html`<section class="home-part" aria-labelledby="courses-${id}">
            <h3 id="courses-${id}">${host.t(title)}</h3>
            <ul class=${isWide ? 'course-cards wide' : 'course-cards'}>
              ${items.map((course) => renderListedCourse(host, course, isWide, see))}
            </ul>
          </section>`,
      )}
  </div>`;
}

/** The courses that are not finished but `except`, a card for each, with the way to all of them when they are too many. Parts `other-courses`, `course-button` and `all-courses`. */
function renderOthers(host: AcademyHost, courses: Academy['courses'], except: string | undefined, { seeCourse, seeCourses }: Pick<HomeWays, 'seeCourse' | 'seeCourses'>, title: AcademyKey = 'academy.otherCourses'): TemplateResult | typeof nothing {
  const others = courses.filter(({ id, finishedAt }) => finishedAt === null && id !== except);
  if (others.length === 0) return nothing;
  return html`<section class="home-part" part="other-courses" aria-labelledby="others-title">
    <div class="home-title">
      <h3 id="others-title">${host.t(title)}</h3>
      ${others.length > OTHERS_SHOWN ? html`<button type="button" class="quiet" part="all-courses" @click=${seeCourses}>${host.t('academy.allCourses', { count: String(courses.length) })}</button>` : nothing}
    </div>
    <ul class=${others.length === 1 ? 'course-cards wide' : 'course-cards'}>
      ${others.slice(0, OTHERS_SHOWN).map((course) => renderCourseCard(host, course, 'course-button', seeCourse))}
    </ul>
  </section>`;
}

/** What the page of a finished course shows, and where it leads. */
export interface Finish {
  readonly crumbs: TemplateResult;
  /** The path it was opened from, and what follows it there: its next course, or how the path ends. */
  readonly path: { readonly note: TemplateResult; readonly next: AcademyCourseSummary | undefined; readonly goOn: () => void; readonly end: TemplateResult | typeof nothing } | undefined;
  /** None when it gives none. */
  readonly certificate: { readonly sheet: TemplateResult | typeof nothing; readonly isReady: boolean; readonly see: (origin: Element) => void } | undefined;
  readonly courses: Academy['courses'];
  /** Every step of the course, which opens again. */
  readonly steps: TemplateResult;
}

/**
 * The page of a finished course: that it is, with its certificate, in the band; then what to go on with, which is the next course of its path or any other, and its steps. Parts `course-finish`,
 * `cover-progress`, `see-certificate`, `certificate-sheet`, `next-course` and those of the other courses and of the steps.
 */
export function renderFinish(host: AcademyHost, course: AcademyCourse, { crumbs, path, certificate, courses, steps }: Finish, ways: Pick<HomeWays, 'seeCourse' | 'seeCourses'>): TemplateResult {
  const next = path?.next;
  return html`<div class="page" part="page">
    <section class="cover-head band cover-finish" part="cover-head cover course-finish" aria-labelledby="finish-title">
      <div class="band-about finish-about">
        ${crumbs}
        <h2 id="finish-title" tabindex="-1">${withTitle(host, 'academy.finishedTitle', 'course', course.title, course.language)}</h2>
        ${renderFinishedDay(host, course)} ${path === undefined ? nothing : path.note}
        ${certificate === undefined
          ? nothing
          : html`${certificate.isReady ? html`<p>${host.t('academy.certificateReady')}</p>` : nothing}
              <button type="button" class="action" part="see-certificate" @click=${(event: Event) => certificate.see(event.currentTarget as Element)}>${host.t('academy.seeCertificate')}</button>`}
      </div>
      ${certificate === undefined || certificate.sheet === nothing ? nothing : html`<div class="finish-sheet" @click=${(event: Event) => certificate.see(event.currentTarget as Element)}>${certificate.sheet}</div>`}
    </section>
    <div class="cover-main" part="cover-main">
      ${next !== undefined
        ? html`<section class="home-part" aria-labelledby="next-title">
            <h3 id="next-title">${host.t('academy.nextPathCourse')}</h3>
            <ul class="course-cards">
              ${renderCourseCard(host, next, 'next-course', () => path?.goOn())}
            </ul>
          </section>`
        : html`${path === undefined || path.end === nothing ? nothing : html`<div class="finish-path">${path.end}</div>`} ${renderOthers(host, courses, course.id, ways, 'academy.anotherCourse')}`}
      ${steps}
    </div>
  </div>`;
}

/** A page of the menu: what it is and its search, what there is, each on its own ground. `band`: the head has the colour of the header, with `beside` in it. Parts `page`, `cover-head` and `cover-main`. */
export const renderCoverPage = (head: TemplateResult, main: TemplateResult, { band, beside = nothing }: { readonly band: boolean; readonly beside?: TemplateResult | typeof nothing } = { band: false }): TemplateResult =>
  html`<div class="page" part="page">
    <div class=${band ? 'cover-head band home-band' : 'cover-head'} part="cover-head">${head} ${beside}</div>
    <div class="cover-main" part="cover-main">${main}</div>
  </div>`;

/** The page while the home is read, or when it could not be: the colour stays, so that nothing jumps. */
export const renderCoverWaiting = (state: TemplateResult): TemplateResult =>
  html`<div class="page" part="page">
    <div class="cover-head band home-band waiting"></div>
    <div class="cover-main" part="cover-main">${state}</div>
  </div>`;

/** Under every page of the menu, of a course and of a path: who sees what is opened, and the links of the page around. Part `cover-foot`. */
export const renderCoverFoot = (note: TemplateResult | typeof nothing): TemplateResult => html`<div class="cover-foot" part="cover-foot">${note}<slot name="links"></slot></div>`;

/** The home under its band, which already has the course to go on with: what there is by topic, the other courses and the finished ones. */
export const renderCoverHome = (host: AcademyHost, { courses, current, sections }: Academy, ways: HomeWays & TopicCardWays): TemplateResult =>
  html`${renderTopicCards(host, sections, ways)} ${renderOthers(host, courses, current?.id, ways)} ${renderFinished(host, courses, ways)}`;
