import type { Academy, AcademyArticle, AcademyCourse, AcademyCourseSummary, CustomerExam } from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { TemplateResult } from 'lit';
import { isCurrent, renderFinished, renderTopics, sayStage, stagesOf } from './academy-home.js';
import type { HomeWays, Stage } from './academy-home.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { WIDE } from './academy-menu.js';
import type { MenuPage } from './academy-menu.js';
import { aboutCourse, isDue, isStarted, nextOf, renderAudience, renderLanguage, renderProgress, withTitle } from './academy-courses.js';
import type { AcademyHost } from './academy-courses.js';
import { FEW_ROWS, sayTerms } from './academy-exam-page.js';
import type { ExamTaker, OpenExam } from './academy-exam.js';
import { coursePictureStyles, renderCoursePicture } from './course-picture.js';
import { award, back as goBack, check, chevron, menu } from './icons.js';

/** ADR-0176 §3: the academy as the whole page of a portal. Its coloured half stays beside every page; where both do not fit it goes over them. */
export const COVER = 'cover';

/** How wide the portal has to be for the cover to stay beside the page. */
const BESIDE = css`academy (width >= 60rem)`;
/** The same, asked from inside the page, which is a container of its own. */
const WITH_COVER = css`portal (width >= 60rem)`;

/** The steps that fit in the cover, its exam and its certificate included. The page of the course has them all. */
const MAX_STEPS = 9;
/** How many other courses the home offers; «Cursos» has them all. */
const OTHERS_SHOWN = 3;

export const coverStyles = css`
  ${coursePictureStyles}
  .cover {
    --_cover-side: clamp(1.25rem, 5cqi, 2.5rem);
    container: portal / inline-size;
    display: flex;
    flex-direction: column;
    min-block-size: 100dvh;
    background: var(--_surface);
  }
  .cover-brand,
  .cover-menu,
  .cover-body {
    background: var(--_header-bg);
    color: var(--_header-ink);
  }
  /* What marks where to go on (ADR-0182 §1): the highlight of the brand, or the ink of the cover. It is never the colour of a text. */
  .cover-body {
    --_highlight: var(--_product-highlight, var(--_header-ink));
    --_on-highlight: var(--_product-highlight-ink, var(--_header-bg));
  }
  .cover :is(.cover-brand, .cover-menu, .cover-body) :focus-visible {
    outline-color: var(--_header-ink);
  }
  .cover-brand {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--_space-3);
    min-width: 0;
    padding: var(--_space-3) var(--_cover-side);
  }
  .cover-brand slot {
    display: block;
    min-width: 0;
  }
  .cover-button {
    display: inline-flex;
    flex: none;
    align-items: center;
    gap: var(--_space-2);
    min-height: var(--_tap);
    padding: 0 var(--_space-1);
    border: 0;
    background: none;
    font-weight: 700;
    cursor: pointer;
  }
  /* Folded where the page is narrow: it opens in its place, under the button. */
  .cover-menu {
    display: none;
    gap: var(--_space-3);
    padding: 0 var(--_cover-side) var(--_space-4);
  }
  .cover-menu.open {
    display: grid;
  }
  .cover-menu ul {
    display: flex;
    flex-direction: column;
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
  .cover-item:hover span {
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
  .cover-tools {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--_space-1) var(--_space-4);
  }
  .cover-tools .text-size button {
    border-color: transparent;
  }
  .cover-body {
    display: none;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: var(--_space-3);
    padding: var(--_space-2) var(--_cover-side) var(--_space-5);
    overflow-wrap: anywhere;
  }
  /* Where the page is narrow it is only over the home and over the page of its course: what is read comes first. */
  .cover.first .cover-body {
    display: grid;
  }
  .cover-body .action svg {
    flex: none;
  }
  .cover-title {
    font-family: var(--_font-heading);
    font-weight: 800;
  }
  .cover-course {
    justify-self: start;
    min-height: var(--_tap);
    margin-block-start: calc(-1 * var(--_space-3));
    padding: 0;
    border: 0;
    background: none;
    font-family: var(--_font-heading);
    font-weight: 800;
    text-align: start;
    cursor: pointer;
  }
  .cover-course,
  .cover-body h2 {
    font-size: 1.875rem;
    line-height: 1.12;
    letter-spacing: -0.025em;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }
  .cover-course:hover {
    text-decoration: underline;
    text-decoration-thickness: 2px;
    text-underline-offset: 0.18em;
  }
  .cover-outline .cover-course {
    margin-block-start: 0;
  }
  .cover-body.whole slot {
    display: contents;
  }
  .cover-body :is(.progress, .course-about, .article-mark, .audience) {
    color: inherit;
  }
  .cover-body .progress {
    font-size: 0.9375rem;
    font-weight: 500;
  }
  .cover-body progress,
  .cover-body progress::-webkit-progress-bar {
    background: color-mix(in srgb, var(--_header-ink) 26%, var(--_header-bg));
  }
  .cover-body progress {
    flex: 1 1 100%;
    block-size: 0.625rem;
  }
  .cover-body progress::-webkit-progress-value {
    background: var(--_highlight);
  }
  .cover-body progress::-moz-progress-bar {
    background: var(--_highlight);
  }
  /* Where the page is narrow the steps are folded: what comes next is the button over them. */
  .cover-fold {
    order: 1;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--_space-2);
    min-height: var(--_tap);
    margin-block-end: calc(-1 * var(--_space-3));
    padding: 0 var(--_space-3);
    border: 0;
    background: none;
    font-size: 1rem;
    font-weight: 700;
    cursor: pointer;
  }
  .cover-fold svg {
    transform: rotate(90deg);
  }
  .cover-fold[aria-expanded='true'] svg {
    transform: rotate(-90deg);
  }
  .cover-fold + .cover-steps {
    order: 2;
    margin-block-start: var(--_space-3);
  }
  .cover-fold + .cover-sections {
    order: 2;
    margin-block-start: var(--_space-3);
  }
  :is(.cover-steps, .cover-sections).folded {
    display: none;
  }
  .cover-steps {
    --_mark: 2.25rem;
    display: grid;
    gap: 0.125rem;
    margin: 0 calc(-1 * var(--_space-2));
    padding: 0;
    list-style: none;
  }
  .cover-steps li,
  .cover-end {
    display: grid;
    grid-template-columns: var(--_mark) minmax(0, 1fr);
    align-items: center;
    column-gap: 0.875rem;
    padding: var(--_space-1) var(--_space-2);
    border-radius: var(--_radius-control);
  }
  .cover-steps [aria-current],
  .cover-end[aria-current] {
    background: var(--_header-current);
  }
  .cover-body .stage-mark {
    border: 2px solid currentColor;
    background: none;
    color: inherit;
    font-size: 0.9375rem;
    font-weight: 800;
  }
  .cover-body .passed .stage-mark {
    border-color: transparent;
    background: color-mix(in srgb, var(--_header-ink) 22%, var(--_header-bg));
  }
  .cover-body [aria-current] > .stage-mark {
    border-color: var(--_highlight);
    background: var(--_highlight);
    color: var(--_on-highlight);
  }
  .cover-step {
    display: flex;
    align-items: center;
    min-height: var(--_tap);
    padding: 0;
    border: 0;
    background: none;
    font-size: 1rem;
    font-weight: 500;
    line-height: 1.35;
    text-align: start;
    overflow-wrap: anywhere;
  }
  button.cover-step {
    cursor: pointer;
  }
  button.cover-step:hover,
  .cover-section:hover .cover-section-title {
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
  [aria-current] > .cover-step {
    font-weight: 800;
  }
  /* A course by its sections: a line between them, and the steps of the one that is open. */
  .cover-sections {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .cover-sections > li {
    border-block-start: 1px solid color-mix(in srgb, var(--_header-ink) 32%, var(--_header-bg));
  }
  .cover-section {
    display: grid;
    grid-template-columns: 1.25rem minmax(0, 1fr) auto;
    align-items: center;
    gap: var(--_space-2);
    width: 100%;
    min-height: 3rem;
    padding: var(--_space-2) 0;
    border: 0;
    background: none;
    font-size: 1rem;
    font-weight: 700;
    line-height: 1.35;
    text-align: start;
    overflow-wrap: anywhere;
    cursor: pointer;
  }
  .cover-section[aria-expanded='true'] > svg {
    transform: rotate(90deg);
  }
  .cover-section-progress {
    display: inline-flex;
    align-items: center;
    gap: var(--_space-1);
    font-size: 0.875rem;
    font-weight: 600;
    white-space: nowrap;
  }
  .cover-section-progress svg {
    width: 1rem;
    height: 1rem;
  }
  .cover-sections .cover-steps {
    --_mark: 1.75rem;
    margin-inline: 0;
    padding-block-end: var(--_space-3);
  }
  .cover-sections :is(.stage-mark, .cover-step) {
    font-size: 0.9375rem;
  }
  .cover-sections .stage-mark {
    font-size: 0.8125rem;
  }
  .cover-end {
    --_mark: 1.75rem;
    grid-template-columns: var(--_mark) minmax(0, 1fr) auto;
    min-height: 3rem;
    padding-inline: 0;
  }
  .cover-end[aria-current] {
    margin-inline: calc(-1 * var(--_space-2));
    padding-inline: var(--_space-2);
  }
  .cover-end .cover-step {
    font-weight: 700;
  }
  .cover-end .cover-section-progress {
    font-weight: 500;
  }
  .cover-back {
    display: inline-flex;
    align-items: center;
    justify-self: start;
    gap: var(--_space-1);
    min-height: var(--_tap);
    margin-block-end: calc(-1 * var(--_space-3));
    padding: 0;
    border: 0;
    background: none;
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
    font-size: 1.875rem;
    font-weight: 800;
    line-height: 1.12;
    letter-spacing: -0.025em;
  }
  .cover-exam-title + p {
    margin-block-start: calc(-1 * var(--_space-3));
  }
  .cover-questions .cover-step {
    display: grid;
    align-content: center;
    min-height: 3.25rem;
  }
  .cover-questions .cover-step .said {
    font-size: 0.875rem;
    font-weight: 500;
  }
  /* A long exam scrolls in its place, so what sends it stays in sight. */
  .cover-questions.many {
    position: relative;
    max-block-size: max(12rem, 100dvh - 26rem);
    overflow-y: auto;
  }
  .cover-body .action {
    min-height: 3.25rem;
    margin-block-start: var(--_space-3);
    background: var(--_highlight);
    color: var(--_on-highlight);
    font-size: 1.0625rem;
    overflow-wrap: anywhere;
  }
  .cover-body .action:hover {
    background: color-mix(in srgb, var(--_highlight) 88%, var(--_on-highlight));
  }
  /* Where the page is narrow the steps come first, and the certificate is the last of them. */
  .cover-body .course-receives {
    display: none;
    margin-block-start: var(--_space-2);
  }
  /* What is inside measures itself by the room the cover leaves it, not by the whole portal. */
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
    --_page-side: clamp(1.25rem, 10cqi - 1.4rem, 4rem);
    flex: 1 0 auto;
  }
  .cover-page > .reading-page {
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
  .cover-main {
    container: page / inline-size;
    flex: 1 0 auto;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-content: start;
    gap: 2.25rem;
    padding: clamp(1.25rem, 4cqi, 2.25rem) var(--_page-side) clamp(2rem, 5cqi, 3rem);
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
    font-size: 0.875rem;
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
      grid-template-columns: 38% minmax(0, 1fr);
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
  /* The end of a course: the ink of the page, so that it is told from what comes after it. */
  .cover-finish {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--_space-5);
    padding: clamp(1.25rem, 5cqi, 3rem) var(--_page-side);
    background: var(--_lead);
    color: var(--_on-lead);
  }
  .cover-finish :focus-visible {
    outline-color: var(--_on-lead);
  }
  .finish-about {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    justify-items: start;
    align-content: center;
    gap: var(--_space-4);
    overflow-wrap: anywhere;
  }
  .finish-about h2 {
    font-size: 1.875rem;
    line-height: 1.08;
    letter-spacing: -0.035em;
    text-wrap: balance;
  }
  .finish-about p {
    max-width: 30rem;
    color: inherit;
    font-size: 1.0625rem;
  }
  .cover-page .finish-about :is(.crumb, .crumbs svg, .crumbs [aria-current]) {
    color: inherit;
  }
  .finish-about .action {
    min-height: 3.25rem;
    padding-inline: var(--_space-5);
    background: var(--_on-lead);
    color: var(--_lead);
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
    .cover-finish {
      grid-template-columns: minmax(0, 1fr) minmax(0, 23.75rem);
      gap: 2.5rem;
    }
    .cover-finish:not(:has(.finish-sheet)) {
      grid-template-columns: minmax(0, 1fr);
    }
    .finish-about h2 {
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
  @container ${BESIDE} {
    .cover {
      display: grid;
      grid-template-columns: clamp(20rem, 33cqi, 26.25rem) minmax(0, 1fr);
      grid-template-rows: auto minmax(0, 1fr);
    }
    /* The colour of the cover goes down as far as the page does. A header in the colour of the page is told from it by its edge. */
    .cover::before {
      content: '';
      grid-area: 1 / 1 / -1 / 2;
      border-inline-end: 1px solid color-mix(in srgb, var(--_header-ink) 14%, var(--_header-bg));
      background: var(--_header-bg);
    }
    .cover-brand,
    .cover-body,
    .cover.first .cover-body {
      background: none;
    }
    .cover-brand {
      grid-area: 1 / 1;
      padding-block: 1.75rem var(--_space-2);
    }
    .cover-button {
      display: none;
    }
    .cover-menu,
    .cover-menu.open {
      grid-area: 1 / 2;
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: space-between;
      gap: 0 var(--_space-5);
      padding: 1.25rem clamp(1.25rem, 5cqi, 4rem);
      border-block-end: 1px solid color-mix(in srgb, var(--_ink) 35%, var(--_surface));
      background: none;
      color: var(--_ink);
    }
    .cover-menu ul {
      flex-flow: row wrap;
      gap: 0 1.75rem;
    }
    /* It stays while the page moves, and moves by itself when it is the taller. */
    .cover-body,
    .cover.first .cover-body {
      grid-area: 2 / 1;
      position: sticky;
      inset-block-start: 0;
      display: grid;
      align-self: start;
      gap: var(--_space-4);
      max-block-size: 100dvh;
      padding-block: 1.75rem;
      overflow-y: auto;
    }
    .cover-body .course-receives {
      display: grid;
    }
    .cover-title {
      font-size: 1.875rem;
      line-height: 1.12;
      letter-spacing: -0.025em;
      text-wrap: balance;
    }
    .cover-fold {
      display: none;
    }
    .cover-steps,
    .cover-sections.folded,
    .cover-fold + :is(.cover-steps, .cover-sections) {
      order: 0;
      display: grid;
      margin-block-start: 0;
    }
    /* Without a course the page fills the cover: a drawing in the middle, its words at the foot. */
    .cover.first .cover-body.whole,
    .cover-body.whole {
      grid-template-rows: minmax(0, 1fr);
      align-self: stretch;
      block-size: calc(100dvh - 5.25rem);
    }
    .cover-page {
      grid-area: 2 / 2;
    }
    /* ADR-0186: over what is read, only the brand keeps its colour, beside the menu. */
    .cover.reading {
      grid-template-columns: auto minmax(0, 1fr);
    }
    .cover.reading::before {
      grid-area: 1 / 1;
    }
    .cover.reading .cover-brand {
      padding-block: var(--_space-3);
    }
    .cover.reading .cover-page {
      grid-area: 2 / 1 / auto / span 2;
    }
  }
  /* The questions are in the cover: over the one on screen, a band with where it is; under its buttons, who sees what, as the foot of every page. */
  @container ${WITH_COVER} {
    .cover-page .reading-head {
      flex-wrap: nowrap;
    }
    .cover-page .reading-head > :first-child {
      flex: 1;
      min-width: 0;
    }
    .cover-page .reading-about {
      flex: none;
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
    .cover-page .exam-top {
      display: grid;
      gap: var(--_space-3);
      padding: 1.75rem var(--_page-side);
      background: var(--_lead);
      color: var(--_on-lead);
    }
    .cover-page .exam-place {
      color: inherit;
      font-size: 1.25rem;
      font-weight: 700;
    }
    .cover-page .exam-line span {
      block-size: 0.625rem;
    }
    .cover-page .exam-line span:not([class='current'], [class='answered']) {
      background: color-mix(in srgb, var(--_on-lead) 26%, var(--_lead));
    }
    .cover-page .exam-line .answered {
      background: color-mix(in srgb, var(--_on-lead) 62%, var(--_lead));
    }
    .cover-page .exam-line .current {
      background: var(--_on-lead);
    }
    .cover-page .exam-form h3 {
      margin: 2.25rem var(--_page-side) 1.25rem;
      font-size: 2rem;
      line-height: 1.2;
      letter-spacing: -0.03em;
      text-wrap: balance;
    }
    .cover-page :is(.exam-question, .exam-answers) {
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

/** What the cover does with the course it shows. `unfold` shows or hides its steps where the page is narrow; `show`, those of one of its sections. */
export interface CoverWays {
  readonly goOn: (origin: Element) => void;
  readonly see: (origin: Element) => void;
  readonly open: (article: AcademyArticle, origin: Element) => void;
  readonly take: (origin: Element) => void;
  readonly unfold: () => void;
  readonly show: (section: number | undefined) => void;
}

/**
 * The course the customer goes on with, or the one they are in. `at`: the step on screen, whose page has the button that goes on; without it, the cover has it. `unfolded`: its steps show also where the
 * page is narrow. `section`: the one they opened or closed themselves; until then it is that of the step on screen.
 */
export interface CoverCourse {
  readonly course: AcademyCourse;
  readonly at: number | undefined;
  readonly unfolded: boolean;
  readonly section: { readonly open: number | undefined } | undefined;
}

type StepWays = Pick<CoverWays, 'open' | 'take' | 'see'>;

/** The mark of a step and its name, which leads to it when there is somewhere to go. */
function renderStepName(host: AcademyHost, { articles }: AcademyCourse, stage: Stage, { open, take, see }: StepWays): TemplateResult {
  const { mark, name } = sayStage(host, stage);
  const article = stage.kind === 'article' ? articles[stage.place - 1] : undefined;
  const press = article !== undefined ? (origin: Element) => open(article, origin) : stage.kind === 'exam' ? take : stage.kind === 'several' ? see : undefined;
  return html`<span class="stage-mark" aria-hidden=${typeof mark === 'number' ? nothing : 'true'}>${mark}</span>
    ${press === undefined
      ? html`<span class="cover-step">${name}</span>`
      : html`<button type="button" class="cover-step" part="cover-step" data-article=${article?.id ?? nothing} @click=${(event: Event) => press(event.currentTarget as Element)}><span>${name}</span></button>`}`;
}

const isPassed = (stage: Stage): boolean => 'state' in stage && stage.state === 'done';

/** What the page of a finished course shows. */
const isCertificate = ({ kind }: Stage): boolean => kind === 'certificate';

const renderStep = (host: AcademyHost, course: AcademyCourse, stage: Stage, ways: StepWays, isOnScreen = isCurrent): TemplateResult =>
  html`<li class=${isPassed(stage) ? 'passed' : ''} aria-current=${isOnScreen(stage) ? 'step' : nothing}>${renderStepName(host, course, stage, ways)}</li>`;

/** «Seguir con «Crear un folio»», by the name of what comes next. Part `next-step-button`. */
function renderOnwards(host: AcademyHost, course: AcademyCourse, { goOn }: CoverWays): TemplateResult | typeof nothing {
  const next = nextOf(course.articles, -1);
  if (next === undefined && !isDue(course.exam)) return nothing;
  const words = next === undefined ? host.t('academy.takeExam') : withTitle(host, isStarted(course) ? 'academy.continueStep' : 'academy.startStep', 'title', next.title, next.language);
  return html`<button type="button" class="action" part="next-step-button" @click=${(event: Event) => goOn(event.currentTarget as Element)}><span>${words}</span>${chevron('')}</button>`;
}

/** What shows the steps where the page is narrow. Part `steps-button`. */
const renderFold = (host: AcademyHost, count: number, unfolded: boolean, unfold: () => void): TemplateResult =>
  html`<button type="button" class="cover-fold" part="steps-button" aria-expanded=${unfolded ? 'true' : 'false'} aria-controls="cover-steps" @click=${unfold}>${host.t('academy.seeSteps', { count: String(count) })}${chevron('')}</button>`;

/** How many steps there are to take: the certificate is none. */
const stepsIn = ({ articles, exam }: AcademyCourse): number => articles.length + (exam === null ? 0 : 1);

/**
 * Where the customer is in their course: how far, the steps near them and the button that goes on. A long course counts the far ones together, and leads to all of them. Where the page is narrow the steps
 * are folded, since the page is under them. Parts `cover`, `cover-course`, `cover-progress`, `steps-button`, `cover-steps`, `cover-step` and `next-step-button`.
 */
export function renderCoverCourse(host: AcademyHost, { course, at, unfolded, section }: CoverCourse, ways: CoverWays): TemplateResult {
  const title = html`<button type="button" class="cover-course" part="cover-course" lang=${course.language} @click=${(event: Event) => ways.see(event.currentTarget as Element)}>${course.title}</button>`;
  if (at !== undefined && course.sections.length > 0) return renderOutline(host, course, at, title, section, ways);
  const count = stepsIn(course);
  const folds = at === undefined && count > 1;
  return html`<section class="cover-body" part="cover" aria-label=${course.title}>
    <p part="cover-progress">${host.t('academy.yourCourse')} · ${aboutCourse(host, { ...course, articleCount: course.articles.length })}</p>
    ${title}
    ${folds ? renderFold(host, count, unfolded, ways.unfold) : nothing}
    <ol id="cover-steps" class=${folds && !unfolded ? 'cover-steps folded' : 'cover-steps'} part="cover-steps">
      ${stagesOf(course, MAX_STEPS, at).map((stage) => renderStep(host, course, stage, ways))}
    </ol>
    ${at === undefined ? renderOnwards(host, course, ways) : nothing}
  </section>`;
}

/**
 * A course by its sections (ADR-0177 §2) beside what is open of it: how many articles of each are completed and the steps of one at a time, then its exam and its certificate. Parts `cover-section`,
 * `cover-section-button` and `cover-end`.
 */
function renderOutline(host: AcademyHost, course: AcademyCourse, at: number, title: TemplateResult, chosen: CoverCourse['section'], ways: CoverWays): TemplateResult {
  return html`<section class="cover-body cover-outline" part="cover" aria-label=${course.title}>
    ${title}
    <p class="progress" part="cover-progress">${renderProgress(host, { ...course, articleCount: course.articles.length, givesCertificate: false })}</p>
    ${renderSections(host, course, stagesOf(course, Number.POSITIVE_INFINITY, at), course.articles[at]?.id, chosen, ways)}
  </section>`;
}

/**
 * The cover of a finished course, whose page says so: the day, and every step, which are nowhere else. Where the page is narrow they are folded. Parts `cover`, `cover-title`, `cover-progress`,
 * `steps-button` and those of the steps or of the sections.
 */
export function renderCoverFinished(host: AcademyHost, { course, unfolded, section }: Omit<CoverCourse, 'at'>, ways: CoverWays): TemplateResult {
  const stages = stagesOf(course, Number.POSITIVE_INFINITY, course.articles.length);
  const list = unfolded ? '' : 'folded';
  return html`<section class="cover-body cover-finished" part="cover" aria-label=${course.title}>
    <p class="cover-title" part="cover-title" lang=${course.language}>${course.title}</p>
    <p class="progress" part="cover-progress">${renderProgress(host, { ...course, articleCount: course.articles.length, givesCertificate: false })}</p>
    ${renderFold(host, stepsIn(course), unfolded, ways.unfold)}
    ${course.sections.length > 0
      ? renderSections(host, course, stages, undefined, section, ways, { list, isOnScreen: isCertificate })
      : html`<ol id="cover-steps" class="cover-steps ${list}" part="cover-steps">
          ${stages.map((stage) => renderStep(host, course, stage, ways, isCertificate))}
        </ol>`}
  </section>`;
}

/** The sections of a course, one of them open, then its exam and its certificate. `reading`: the article on screen, whose section opens by itself. */
function renderSections(
  host: AcademyHost,
  course: AcademyCourse,
  stages: readonly Stage[],
  reading: string | undefined,
  chosen: CoverCourse['section'],
  ways: CoverWays,
  { list, isOnScreen }: { readonly list: string; readonly isOnScreen: (stage: Stage) => boolean } = { list: '', isOnScreen: isCurrent },
): TemplateResult {
  const { articles, sections } = course;
  const open = chosen === undefined ? sections.findIndex(({ articleIds }) => reading !== undefined && articleIds.includes(reading)) : chosen.open;
  return html`<ul id="cover-steps" class="cover-sections ${list}">
      ${sections.map(({ title: name, language, articleIds, completedCount }, index) => {
        const [isOpen, id, params] = [index === open, `cover-section-${index}`, { done: String(completedCount), count: String(articleIds.length) }];
        return html`<li part="cover-section">
          <button type="button" class="cover-section" part="cover-section-button" aria-expanded=${isOpen ? 'true' : 'false'} aria-controls=${isOpen ? id : nothing} @click=${() => ways.show(isOpen ? undefined : index)}>
            ${chevron('')}<span class="cover-section-title" lang=${language}>${name}</span>
            <span class="cover-section-progress">${completedCount === articleIds.length ? check('') : nothing}<span aria-hidden="true">${host.t('academy.sectionProgress', params)}</span> <span class="visually-hidden">${host.t('academy.sectionProgressAbout', params)}</span></span>
          </button>
          ${isOpen
            ? html`<ol id=${id} class="cover-steps" part="cover-steps">
                ${stages.filter((stage, place) => stage.kind === 'article' && articleIds.includes(articles[place]?.id ?? '')).map((stage) => renderStep(host, course, stage, ways))}
              </ol>`
            : nothing}
        </li>`;
      })}
      ${stages.slice(articles.length).map(
        (stage) =>
          html`<li>
            <div class=${isPassed(stage) ? 'cover-end passed' : 'cover-end'} part="cover-end" aria-current=${isOnScreen(stage) ? 'step' : nothing}>
              ${renderStepName(host, course, stage, ways)} ${stage.kind === 'certificate' && course.finishedAt === null ? html`<span class="cover-section-progress">${host.t('academy.atTheEnd')}</span>` : nothing}
            </div>
          </li>`,
      )}
    </ul>`;
}

/**
 * The questions of the exam on screen in place of the steps of its course (ADR-0170 §6): what it takes, whether each one was answered, and what sends it. Parts `cover-back`, `cover-progress`,
 * `cover-steps` and `cover-step`.
 */
export function renderCoverExam(host: AcademyHost, taker: ExamTaker, open: OpenExam, exam: CustomerExam, back: () => void): TemplateResult {
  const { questions } = exam;
  const { at, title, language, sending } = open;
  const row = (place: number, mark: TemplateResult | number, name: TemplateResult | string, answered: boolean): TemplateResult =>
    html`<li class=${answered && place !== at ? 'passed' : ''} aria-current=${place === at ? 'step' : nothing}>
      <span class="stage-mark" aria-hidden=${typeof mark === 'number' ? nothing : 'true'}>${mark}</span>
      <button type="button" class="cover-step" part="cover-step" aria-disabled=${sending ? 'true' : 'false'} @click=${() => taker.goTo(place)}>${name}</button>
    </li>`;
  return html`<section class="cover-body cover-exam" part="cover" aria-label=${`${host.t('academy.examOf')} ${title}`}>
    <button type="button" class="cover-back" part="cover-back" @click=${back}>${goBack('')}<span lang=${language ?? nothing}>${title}</span></button>
    <p class="cover-exam-title">${host.t('academy.exam')}</p>
    <p part="cover-progress">${sayTerms(host, exam)}</p>
    <ol class=${questions.length > FEW_ROWS ? 'cover-steps cover-questions many' : 'cover-steps cover-questions'} part="cover-steps">
      ${questions.map(({ id }, index) => {
        const answered = taker.chosenIn(id).length > 0;
        const name = html`<span>${host.t('academy.questionNumber', { place: String(index + 1) })}</span> <span class="said">${host.t(answered ? 'academy.answered' : 'academy.notAnswered')}</span>`;
        return row(index, answered && index !== at ? check('') : index + 1, name, answered);
      })}
    </ol>
    <ul class="cover-steps">${row(questions.length, chevron(''), html`<span>${host.t('academy.checkAndSend')}</span>`, false)}</ul>
  </section>`;
}

/** What a course or a path is about, while its page is open under it or beside it: its title is that of the page. `size` is what it has and takes; `progress`, how far the customer is once they started. `receives` is the certificate it gives. */
export const renderCoverAbout = (host: AcademyHost, title: TemplateResult, about: { readonly description: string; readonly language: string; readonly size: TemplateResult; readonly progress: TemplateResult | undefined } | undefined, receives: TemplateResult | typeof nothing): TemplateResult =>
  html`<section class="cover-body" part="cover">
    <h2 tabindex="-1">${title}</h2>
    ${about === undefined ? nothing : html`<p class="course-about" part="course-description" lang=${about.language}>${about.description}</p> ${renderLanguage(host, about.language)} ${about.size} ${about.progress === undefined ? nothing : html`<p class="progress" part="cover-progress">${about.progress}</p>`} ${receives}`}
  </section>`;

/** Without a course to go on with the cover is of the page around the academy, which knows how it welcomes. */
export const renderCoverSlot = (): TemplateResult => html`<div class="cover-body whole" part="cover"><slot name="cover"></slot></div>`;

/** The brand, and the button that opens the menu where it is folded. Parts `cover-brand` and `menu-button`. */
export const renderCoverBrand = (host: AcademyHost, open: boolean, toggle: () => void): TemplateResult =>
  html`<div class="cover-brand" part="cover-brand">
    <slot name="brand"></slot>
    <button type="button" class="cover-button" part="menu-button" aria-expanded=${open ? 'true' : 'false'} aria-controls="menu" @click=${toggle}>${menu('')}${host.t('academy.menu')}</button>
  </div>`;

/** The pages of the academy, and beside them the size of the text and what the page around puts there. Parts `menu` and `menu-item`. */
export const renderCoverMenu = (name: string, pages: readonly MenuPage[], open: boolean, textSize: TemplateResult): TemplateResult =>
  html`<div id="menu" class=${open ? 'cover-menu open' : 'cover-menu'}>
    <nav part="menu" aria-label=${name}>
      <ul>
        ${pages.map(
          ({ name: page, count, current, part, go }) =>
            html`<li>
              <button type="button" class="cover-item" part=${part === undefined ? 'menu-item' : `menu-item ${part}`} aria-current=${current ? 'page' : nothing} @click=${go}>
                <span>${page}</span>${count === undefined ? nothing : html` <span class="menu-count">${count}</span>`}
              </button>
            </li>`,
        )}
      </ul>
    </nav>
    <div class="cover-tools">${textSize}<slot name="actions"></slot></div>
  </div>`;

/** A course to open, as a card. */
const renderCourseCard = (host: AcademyHost, course: AcademyCourseSummary, named: string, see: (course: AcademyCourseSummary, origin: Element) => void): TemplateResult =>
  html`<li>
    <button type="button" class="card course-card-button" part=${named} data-course=${course.id} @click=${(event: Event) => see(course, event.currentTarget as Element)}>
      ${renderCoursePicture(host, course)}
      <span class="course-words">
        <span class="article-title" lang=${course.language}>${course.title}</span> <span class="article-summary" lang=${course.language}>${course.description}</span>
        <span class="row-about">${aboutCourse(host, course)} ${course.givesCertificate ? html`<span class="gives">${award('')}${host.t('academy.withCertificate')}</span>` : nothing} ${renderLanguage(host, course.language)}</span>
      </span>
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
    <ul class="course-cards">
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
}

/**
 * The page of a finished course: that it is, over the ink, with its certificate; then what to go on with, which is the next course of its path or any other. Parts `course-finish`, `see-certificate`,
 * `certificate-sheet`, `next-course` and those of the other courses.
 */
export function renderFinish(host: AcademyHost, course: AcademyCourse, { crumbs, path, certificate, courses }: Finish, ways: Pick<HomeWays, 'seeCourse' | 'seeCourses'>): TemplateResult {
  const next = path?.next;
  return html`<div class="page" part="page">
    <section class="cover-finish" part="course-finish" aria-labelledby="finish-title">
      <div class="finish-about">
        ${crumbs}
        <h2 id="finish-title" tabindex="-1">${withTitle(host, 'academy.finishedTitle', 'course', course.title, course.language)}</h2>
        ${path === undefined ? nothing : path.note}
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
    </div>
  </div>`;
}

/** A page of the menu: what it is and its search, what there is, each on its own ground. Parts `page`, `cover-head` and `cover-main`. */
export const renderCoverPage = (head: TemplateResult, main: TemplateResult): TemplateResult =>
  html`<div class="page" part="page">
    <div class="cover-head" part="cover-head">${head}</div>
    <div class="cover-main" part="cover-main">${main}</div>
  </div>`;

/** Under every page of the menu, of a course and of a path: who sees what is opened, and the links of the page around. Part `cover-foot`. */
export const renderCoverFoot = (note: TemplateResult | typeof nothing): TemplateResult => html`<div class="cover-foot" part="cover-foot">${note}<slot name="links"></slot></div>`;

/** The home beside the cover, which already has the course to go on with: what there is by topic, the other courses and the finished ones. */
export const renderCoverHome = (host: AcademyHost, { courses, current, sections }: Academy, ways: HomeWays): TemplateResult =>
  html`${renderTopics(host, sections, ways.seeTopic, 'academy.browseTopics')} ${renderOthers(host, courses, current?.id, ways)} ${renderFinished(host, courses, ways)}`;
