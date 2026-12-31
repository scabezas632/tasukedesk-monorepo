import type {
  Academy,
  AcademyArticle,
  AcademyCourse,
  AcademyCourseSummary,
  AcademyLearningPath,
  AcademyLearningPathSummary,
  AcademySection,
  AcademySectionSummary,
  CompanyPersonList,
  CompanySubjectList,
  CustomerExam,
  FoundArticle,
  OfferedCertificateList,
  OfferedExam,
} from '@tasuke/sdk';
import { css, html, nothing } from 'lit';
import type { PropertyValues, TemplateResult } from 'lit';
import { cache } from 'lit/directives/cache.js';
import { classMap } from 'lit/directives/class-map.js';
import { completeArticle, readAcademy, readCertificates, readCompanyPeople, readCompanySubjects, readCourse, readLearningPath, readSection, searchAcademy } from '../api/academy-api.js';
import type { WidgetApi } from '../api/widget-api.js';
import { formatDay } from '../format/dates.js';
import { translateAcademy } from '../i18n/academy-messages.js';
import type { AcademyKey } from '../i18n/academy-messages.js';
import { calloutColors, doneColor, theme } from '../theme/theme.js';
import { isVideoExpanded, keepVideoExpanded, renderBesideVideo, videoScriptStyles } from './academy-video-script.js';
import type { VideoTab } from './academy-video-script.js';
import { lessonStyles, renderCourseContent, renderCourseStrip } from './academy-lesson.js';
import { outlineOf, outlineStyles, OutlineWatch, renderOutline } from './academy-outline.js';
import { phoneStyles, renderPageTabs, renderSteps } from './academy-phone.js';
import { progressPageStyles, renderProgressPage, sayProgress } from './academy-progress.js';
import type { ContentWays } from './academy-lesson.js';
import { articlePageStyles, hasArticle, renderMore, renderCourseCard } from './academy-article.js';
import { BarLift } from './academy-bar.js';
import { certificateStyles, CertificateViewer, mayBeShared, renderCertificate, renderCertificateList, renderSeeCertificate } from './academy-certificates.js';
import type { OpenCertificate } from './academy-certificates.js';
import { companyStyles, firstOf, PersonViewer, renderCompanyHead, renderCompanyPeople, renderCompanySubjects, seeMore, startOf, SubjectViewer } from './academy-company.js';
import type { CompanyWay, OpenRow, Paged, Unread } from './academy-company.js';
import { CourseImages } from './course-images.js';
import { aboutExam, ExamTaker, renderExamOffer } from './academy-exam.js';
import { examStyles, renderExam } from './academy-exam-page.js';
import { crumbStyles, renderCrumbs } from './academy-crumbs.js';
import type { Crumbs } from './academy-crumbs.js';
import type { OpenExam } from './academy-exam.js';
import { COVER, coverStyles, isInOptions, renderCoverBrand, renderCoverCourse, renderCoverCourses, renderCoverExam, renderCoverFoot, renderCoverHome, renderCoverMenu, renderCoverOptions, renderCoverPage, renderCoverSlot, renderCoverWaiting, renderFinish } from './academy-cover.js';
import { coursePageStyles, renderCourseBand, renderCourseLayout, renderCourseList, renderPathBand } from './academy-course-page.js';
import type { Finish } from './academy-cover.js';
import { homeStyles, renderHome } from './academy-home.js';
import { menuStyles, renderMenu, renderMenuBar } from './academy-menu.js';
import type { AcademyMenu, MenuPage } from './academy-menu.js';
import { inPlace, isDue, nextOf, courseStyles, renderLanguage, renderLength, renderCourses, renderLearningPaths, timeOf, withTitle } from './academy-courses.js';
import { isGone, LatestRead, LOADING, renderUnread, settled } from './academy-read.js';
import type { Read } from './academy-read.js';
import { ELSEWHERE, lookApart, nothingFoundStyles, renderNothingFound, renderNothingHead } from './academy-nothing-found.js';
import { foundStyles, renderCoverFound } from './academy-found.js';
import type { FoundWays } from './academy-found.js';
import { renderScreen, screenStyles } from './academy-screen.js';
import { answeredOf, foundTitle, renderFound, renderSearch, searchStyles } from './academy-search.js';
import { TOPICS_TITLE, topicCardStyles } from './academy-topic-cards.js';
import type { Answered, Found } from './academy-search.js';
import { renderTopic, topicProgress, topicStyles } from './academy-topic.js';
import { receivesOfPath, renderPathSteps, renderPathWalk, renderReceives, renderSheetOf, renderWalk, walkStyles } from './academy-walk.js';
import { checkedPlace, isSamePlace, placeInAddress } from './academy-place.js';
import type { AcademyMenuPage, AcademyPlace } from './academy-place.js';
import type { PathWays, Receiver, WalkWays } from './academy-walk.js';
import { ArticleReader } from './article-reader.js';
import type { ArticleReadDetail, ArticleToOpen, ArticleToRead, OpenArticle } from './article-reader.js';
import { articleStyles, renderArticleCard } from './article-view.js';
import { sheetStyles } from './certificate-sheet.js';
import { award, back, building, check, chevron, clock, house, info, route, steps } from './icons.js';
import { markdownStyles } from './message-body.js';
import { askAgain, renderState } from './state-view.js';
import { TasukeElement } from './tasuke-element.js';
import { renderTextSize, textSizeStyles } from './text-size-control.js';

/** How long the customer stops writing before the words are searched for. */
const PAUSE_MS = 300;
/** Fewer letters find anything. */
const MIN_WORDS = 2;
/** What says which academy this is; the token only says whose. */
const ACADEMY = ['apiUrl', 'productKey', 'groupKey'] as const;

/** What `tasuke:place-changed` says. */
export interface AcademyPlaceDetail {
  readonly place: AcademyPlace;
}

/** A page of the menu that is open in place of the home, a topic, «Mis certificados» or «Avance de tu empresa», in one of its two ways: its name is known from there. */
interface OpenList<K extends 'section' | 'certificates' | CompanyWay, T> {
  readonly kind: K;
  readonly id: string;
  readonly label: string | null;
  readonly content: Read<T>;
}
/** «Cursos» has nothing of its own to read: the home brings them all. */
interface OpenCourses {
  readonly kind: 'courses';
  readonly id: 'courses';
}
/** «Rutas», the same: the home brings the paths. */
interface OpenLearningPaths {
  readonly kind: 'paths';
  readonly id: 'paths';
}
type OpenFromHome = OpenCourses | OpenLearningPaths;
type OpenSection = OpenList<'section', AcademySection>;
type OpenCertificates = OpenList<'certificates', OfferedCertificateList>;
type OpenPeople = OpenList<'people', Paged<CompanyPersonList>>;
type OpenSubjects = OpenList<'subjects', CompanySubjectList>;
type OpenToRead = OpenSection | OpenCertificates | OpenPeople | OpenSubjects;
type OpenListed = OpenFromHome | OpenToRead;

/** A path that is open over «Rutas», and under the course opened from it (ADR-0177 §4). */
interface OpenPath {
  readonly id: string;
  readonly title: string;
  readonly language?: string | undefined;
  readonly content: Read<AcademyLearningPath>;
}

/** A course that is open over the page it was opened from. */
interface OpenCourse {
  readonly id: string;
  readonly title: string;
  readonly language?: string | undefined;
  readonly content: Read<AcademyCourse>;
}

/** «Avance de tu empresa», seen one way or the other: it is the same place, so going from one to the other leaves the focus on what was pressed. */
const companyBy = (kind: CompanyWay): OpenToRead => ({ kind, id: 'company', label: null, content: LOADING });
const isOfCompany = (list: OpenListed): list is OpenPeople | OpenSubjects => list.kind === 'people' || list.kind === 'subjects';
const COURSES: OpenCourses = { kind: 'courses', id: 'courses' };
const LEARNING_PATHS: OpenLearningPaths = { kind: 'paths', id: 'paths' };
const isFromHome = (list: OpenListed): list is OpenFromHome => list.kind === 'courses' || list.kind === 'paths';
const CERTIFICATES: OpenToRead = { kind: 'certificates', id: 'certificates', label: null, content: LOADING };
const topicOf = ({ id, label }: Pick<AcademySectionSummary, 'id' | 'label'>): OpenToRead => ({ kind: 'section', id, label, content: LOADING });

/**
 * Where the customer is: in a page of the menu, which is the home or a list in its place, or in what lies over it. A path lies over «Rutas», a course over its page or its path, an article over either, an exam over its article or its course, and a certificate over whichever it was opened from.
 */
interface Place {
  readonly kind: 'home' | 'list' | 'path' | 'course' | 'article' | 'exam' | 'certificate';
  readonly id: string;
}

const DEPTH: Readonly<Record<Place['kind'], number>> = { home: 0, list: 1, path: 2, course: 3, article: 4, exam: 5, certificate: 6 };

const isSame = (a: Place, b: Place | undefined): boolean => a.kind === b?.kind && a.id === b.id;

/** Whether the academy has anything to read. */
const isEmpty = ({ courses, sections }: Academy): boolean => courses.length + sections.length === 0;

/** `list` with what was read of it; nothing when the answer is no longer for it. */
const withContent = <K extends OpenToRead['kind'], T>(list: OpenList<K, T>, content: Read<T> | undefined): OpenList<K, T> | undefined => (content === undefined ? undefined : { ...list, content });

/** An article as a step of the course it was opened from, by its place in it. */
interface Walk {
  readonly course: AcademyCourse;
  readonly at: number;
}

/**
 * The academy of a product, or of a group of them (ADR-0170 §8), in a page of the product. Its menu stays while the customer goes from a page to another: the home, with the step they go on with
 * by its name, its courses with how far they are in each (§5), its paths of courses (ADR-0177 §4), its published articles by topic (a first-level one, or an alias of the group), «Mis certificados» (§7) and, for whoever follows the
 * training of their company, what its people completed or passed, by person and by content (§10). A search goes over any of them. Each article has «¿Te sirvió?» and «Marcar como leído»,
 * or its exam (§6).
 *
 * `article-id` is the article open, whoever opened it: the customer (it is reflected), the page, or `?tasuke-article=<id>` in the page's address, read once. The page takes it
 * off to go back. The element never writes the page's address: a page with a router does, from `tasuke:article-opened` and `tasuke:article-closed` ({ articleId }), which
 * say every change. The words the customer searches for go to the search alone, and what they answer in an exam to its correction: never into an address, an attribute or an event. Nor does
 * their name, which their certificates carry, or that of anybody of their company.
 *
 * Parts: those of `renderTextSize` (ADR-0175), over every page, `page`, those of a lesson of a portal (`academy-lesson.ts`) and of what is beside its video (`academy-video-script.ts`), `header`, `about`, `courses`, `course-button`, `progress`, `back`, `article-button`, `note`, `updated`, `step-count`, `article-length`, `closing`, those of `renderArticleCard`, `article-question`,
 * `article-resolved`, `article-unresolved`, `thanks`, `completion`, `completed`, `complete`, `complete-note`, `complete-error`, `read-bar`, `read-actions`, `read-previous`, `read-next`, `see-certificate`, `next`,
 * `course-done`, `to-course`, `certificates`, `certificate-item`, `certificate-state`, `certificate-button`, `share-certificate`, those of the crumbs (`academy-crumbs.ts`), of a path (`learning-path-note`, `next-course`, `to-path` and those of `academy-walk.ts`), of a course (`academy-walk.ts`), of an article (`academy-article.ts`), those of the menu (`academy-menu.ts`, with `my-certificates` and `company-progress` for two of its items), of the search
 * (`academy-search.ts`), of the two sheets of a certificate (`certificate-sheet.ts`), of what a portal finds (`academy-found.ts`), of the home (`academy-home.ts`, and `academy-topic-cards.ts` in a portal), of a topic (`academy-topic.ts`), of an exam (`academy-exam.ts` and `academy-exam-page.ts`), of a certificate (`academy-certificates.ts`) and of the progress of the
 * company (`academy-company.ts`), `state`, `skeleton`, `tasu`.
 */
export class TasukeAcademy extends TasukeElement {
  static override styles = [
    theme,
    markdownStyles,
    articleStyles,
    courseStyles,
    examStyles,
    certificateStyles,
    companyStyles,
    menuStyles,
    searchStyles,
    nothingFoundStyles,
    foundStyles,
    topicCardStyles,
    homeStyles,
    topicStyles,
    crumbStyles,
    walkStyles,
    articlePageStyles,
    sheetStyles,
    textSizeStyles,
    coverStyles,
    coursePageStyles,
    doneColor(),
    calloutColors(),
    videoScriptStyles,
    lessonStyles,
    phoneStyles,
    progressPageStyles,
    outlineStyles,
    screenStyles,
    css`
      .tools {
        padding: var(--_space-4) var(--_space-4) 0;
      }
      .view {
        display: grid;
        grid-template-columns: minmax(0, 1fr);
        gap: var(--_space-4);
        padding: var(--_space-4);
      }
      .head {
        display: grid;
        gap: var(--_space-1);
        min-width: 0;
      }
      .head h2 {
        font-size: 1.25rem;
        overflow-wrap: anywhere;
      }
      .page > .head h2 {
        font-size: 1.5rem;
        letter-spacing: -0.01em;
      }
      @container page (width >= 34rem) {
        .page > .head h2 {
          font-size: 1.75rem;
        }
      }
      .about {
        color: var(--_muted);
        font-size: 0.875rem;
      }
      /* Focus on a title says where the customer is: it is not something to press. The room above it keeps the way back, or the search, in sight. */
      h2[tabindex='-1'] {
        scroll-margin-block-start: calc(6rem + var(--tasuke-academy-top, 0px));
      }
      [tabindex='-1']:focus {
        outline: none;
      }
      .back {
        justify-self: start;
        margin-inline-start: calc(-1 * var(--_space-2));
        text-align: start;
      }
      .note,
      .found {
        color: var(--_muted);
        font-size: 0.8125rem;
      }
      /* Out of the way while they say nothing, never out of the page: assistive technology announces only a change in what is already there. */
      [role='status']:empty {
        position: absolute;
      }
      .articles h3,
      .articles h4 {
        overflow-wrap: anywhere;
      }
      .articles h4 {
        margin: var(--_space-2) 0 0;
        padding-inline: var(--_space-2);
        color: var(--_muted);
        font-family: var(--_font-heading);
        font-size: 0.8125rem;
        font-weight: 700;
        line-height: 1.25;
      }
      .articles .quiet,
      .view > .action,
      .completion .action,
      .completion .secondary {
        justify-self: start;
      }
      .card.untitled {
        padding-top: var(--_space-2);
      }
      .completion .action,
      .completion .secondary {
        text-align: start;
        overflow-wrap: anywhere;
      }
      /* What is read, and the rows of a course, keep the measure of the article (its 70ch) however wide the page is. */
      .view.article-view {
        max-width: calc(70ch + 4 * var(--_space-4));
      }
      .results {
        max-width: calc(70ch + 2 * var(--_space-4));
      }
      /* The one of several that is chosen, which also carries a check. */
      .secondary[aria-pressed='true'] {
        border-color: var(--_accent);
      }
      .secondary[aria-pressed] svg {
        flex: none;
        color: var(--_accent);
      }
    `,
  ];

  static override properties = {
    articleId: { attribute: 'article-id', reflect: true },
    layout: {},
    place: { attribute: false, noAccessor: true },
    home: { state: true },
    list: { state: true },
    course: { state: true },
    learningPath: { state: true },
    menuOpen: { state: true },
    stepsOpen: { state: true },
    searchOpen: { state: true },
    folds: { state: true },
    videoTab: { state: true },
    videoExpanded: { state: true },
    words: { state: true },
    results: { state: true },
    completing: { state: true },
    more: { state: true },
  };

  /** The article open (attribute `article-id`), whoever opened it; none is the list the customer came from. */
  declare articleId: string | undefined;
  /** `cover` (ADR-0176 §3) makes it the whole page of a portal, which fills its slots `brand`, `actions`, `links` and `cover`; without it, it is a part of a page of the product. */
  declare layout: string | undefined;
  declare private home: Read<Academy>;
  /** The page of the menu they are in; none is the home. */
  declare private list: OpenListed | undefined;
  declare private course: OpenCourse | undefined;
  /** The path they are in; a course over it was opened from it. */
  declare private learningPath: OpenPath | undefined;
  /** A phone folds the menu, and the search. */
  declare private menuOpen: boolean;
  /** The steps of the course over a lesson, where they are not beside it. */
  declare private stepsOpen: boolean;
  declare private searchOpen: boolean;
  /** What they opened of the course in the cover of a portal, until they go somewhere else: its steps, where the page is narrow, and one of its sections. */
  /** In a lesson of a portal (ADR-0186), until they go to another one: the sections of its course they opened or closed, and what the panel beside its video shows. */
  declare private folds: ReadonlyMap<number, boolean>;
  declare private videoTab: VideoTab;
  declare private videoExpanded: boolean;
  /** What the search field says. */
  declare private words: string;
  /** What the words found, which goes over the page; none while there are too few of them to search for. */
  declare private results: Read<Found> | undefined;
  /** The article the customer said they completed, while the API is told of it, and why it could not be. */
  declare private completing: { readonly articleId: string; readonly reason?: AcademyKey } | undefined;

  /** The topic of the article read outside a course, for the others it offers beside it. */
  declare private more: { readonly articleId: string; readonly language: string; readonly content: Read<AcademySection> } | undefined;

  private readonly moreRead = new LatestRead();
  readonly courseImages = new CourseImages(this);
  private readonly reader = new ArticleReader(this, 'ACADEMY');
  private readonly outline = new OutlineWatch(this);
  private readonly exams = new ExamTaker(this, (exam) => this.examPassed(exam));
  private readonly certificates = new CertificateViewer(this);
  private readonly person = new PersonViewer(this, (content) => void this.refused(content));
  private readonly subject = new SubjectViewer(this, (content) => void this.refused(content));
  private readonly bar = new BarLift(this);
  /** What the open certificate was opened from. */
  private under: Place | undefined;
  /** Those of the last read of «Mis certificados», which say the name in the one of a course. */
  private earned: OfferedCertificateList['items'] = [];
  /** The article last pressed: it opens under its title before it is read. */
  private pressed: ArticleToOpen | undefined;
  private readonly homeRead = new LatestRead();
  private readonly listRead = new LatestRead();
  private readonly courseRead = new LatestRead();
  private readonly pathRead = new LatestRead();
  /** The next page of the people of the company, apart from the list, which may be read again meanwhile. */
  private readonly peopleRead = new LatestRead();
  private readonly searchRead = new LatestRead();
  /** The words last searched for: the same ones are not searched for twice in a row. */
  private searched = '';
  private timer: ReturnType<typeof setTimeout> | undefined;
  /** The article the page was last told of. */
  private announced: string | undefined;
  /** Where the customer was at the last update. */
  private last: Place | undefined;
  /** Where the page said to go, until the academy can. */
  private asked: AcademyPlace | undefined;
  /** It is what the address said, which gives way to the article that the page names. */
  private isAddressed = false;
  /** The place the page was last told of. */
  private toldPlace: AcademyPlace = {};
  /** What had the focus before this update, if it was inside the element. */
  private active: Element | null = null;
  /** The customer pressed what moves them: the focus says it only in part, since Safari gives none to a button that is clicked. */
  private moved = false;
  /** They chose a page in the menu, be it the one on screen: its title gets the focus. */
  private chosen = false;
  /** What opened each place that lies over a page: leaving it gives it the focus back. */
  private readonly origins = new Map<Place['kind'], Element | null>();

  constructor() {
    super();
    this.home = LOADING;
    this.menuOpen = false;
    this.stepsOpen = false;
    this.searchOpen = false;
    this.folds = new Map();
    this.videoTab = 'content';
    this.videoExpanded = isVideoExpanded();
    this.words = '';
  }

  /** Where the customer is (ADR-0188), which the page may keep in its address and set again: `tasuke:place-changed` says it whenever it changes, whoever moves them. */
  get place(): AcademyPlace {
    const [{ list, learningPath, course }, article, certificate] = [this, this.reader.open, this.certificates.open];
    return {
      ...(list === undefined ? {} : list.kind === 'section' ? { topic: list.id } : { page: this.pageOf(list) }),
      ...(learningPath === undefined ? {} : { path: learningPath.id }),
      ...(course === undefined ? {} : { course: course.id }),
      ...(article === undefined ? {} : { article: article.id }),
      ...(certificate === undefined ? {} : { certificate: certificate.id }),
    };
  }

  set place(place: AcademyPlace) {
    this.asked = checkedPlace(place);
    this.isAddressed = false;
    this.requestUpdate();
  }

  private pageOf(list: Exclude<OpenListed, OpenSection>): AcademyMenuPage {
    if (isOfCompany(list)) return 'company';
    return list.kind === 'certificates' && this.isCover ? 'progress' : list.kind;
  }

  override t(key: AcademyKey, params?: Readonly<Record<string, string>>): string {
    return translateAcademy(this.language, key, params);
  }

  override connectedCallback(): void {
    if (!this.hasUpdated && !this.articleId) {
      this.place = placeInAddress(window.location.search);
      this.isAddressed = true;
    }
    super.connectedCallback();
  }

  override disconnectedCallback(): void {
    super.disconnectedCallback();
    clearTimeout(this.timer);
  }

  protected override willUpdate(changed: PropertyValues<this>): void {
    const last = this.api;
    super.willUpdate(changed);
    this.active = this.shadowRoot?.activeElement ?? null;
    if (this.api !== last) {
      // The article of another academy is not in this one, unless the page has just named it.
      if (last !== undefined && ACADEMY.some((name) => changed.has(name)) && !changed.has('articleId')) this.articleId = undefined;
      this.startOver();
    }
    if (this.isAddressed && this.articleId && changed.has('articleId')) this.asked = undefined;
    const asked = this.takeAsked();
    if (asked !== undefined) this.goToPlace(asked);
    this.followArticle();
    if (asked?.certificate !== undefined) this.openCertificateOf(asked.certificate);
    // An exam is open over its article or its course: without it under, it is not.
    if (this.exams.open !== undefined && this.exams.open.id !== (this.reader.open ?? this.course)?.id) this.exams.close();
    // So is a certificate over what it was opened from.
    if (this.certificates.open !== undefined && !isSame(this.below, this.under)) this.certificates.close();
    this.followTopic();
    if (this.last !== undefined && !isSame(this.last, this.whereabouts)) [this.folds, this.videoTab] = [new Map(), 'content'];
  }

  protected override updated(changed: PropertyValues<this>): void {
    super.updated(changed);
    this.announceArticle();
    this.announcePlace();
    this.moveFocus();
  }

  /** ADR-0172 §2: what was read in the old language is read again, over what is on screen. */
  protected override readingChanged(): void {
    this.reader.follow();
    void this.exams.follow();
    this.person.reread();
    this.subject.reread();
    void this.readHome();
    if (this.list?.kind !== 'people') void this.readList(); // the people are named, not titled
    void this.readCourse();
    void this.readPath();
    if (this.results?.kind === 'ready') void this.searchAgain();
    else if (this.results !== undefined) void this.search();
  }

  private startOver(): void {
    this.fold();
    this.completing = undefined;
    this.moreRead.drop();
    this.more = undefined;
    this.closeList();
    this.closeCourse();
    this.closePath();
    this.reader.close();
    this.exams.forget();
    this.certificates.close();
    this.earned = [];
    void this.loadHome();
  }

  /** Where the page said to go, once there is an academy, unless they are there. */
  private takeAsked(): AcademyPlace | undefined {
    const { asked } = this;
    if (this.api === undefined || asked === undefined) return undefined;
    this.asked = undefined;
    return isSamePlace(asked, this.place) ? undefined : asked;
  }

  /** Opens what a place says, and nothing else, under what is read already: what was open stays as it is. What they searched for stays too under the same page, as when they leave an article. */
  private goToPlace({ page, topic, path, course, article }: AcademyPlace): void {
    const last = this.place;
    this.stepsOpen = false;
    this.certificates.close();
    this.exams.close();
    if (page !== last.page || topic !== last.topic) {
      this.fold();
      this.openMenuPage(page, topic);
    }
    const { courses, learningPaths } = this.home.kind === 'ready' ? this.home.value : { courses: [], learningPaths: [] };
    if (path === undefined) this.closePath();
    else if (path !== last.path) {
      this.learningPath = { title: this.t('academy.learningPath'), ...learningPaths.find(({ id }) => id === path), id: path, content: LOADING };
      void this.readPath();
    }
    if (course === undefined) this.closeCourse();
    else if (course !== last.course) {
      this.course = { title: this.t('academy.foundCourse'), ...courses.find(({ id }) => id === course), id: course, content: LOADING };
      void this.readCourse();
    }
    this.articleId = article;
  }

  private openMenuPage(page: AcademyMenuPage | undefined, topic: string | undefined): void {
    if (topic !== undefined) this.loadList(topicOf({ id: topic, label: null }));
    else if (page === 'certificates' || page === 'progress') this.loadList(CERTIFICATES);
    else if (page === 'company') this.loadList(companyBy('people'));
    else {
      this.closeList();
      this.list = page === undefined ? undefined : page === 'courses' ? COURSES : LEARNING_PATHS;
    }
  }

  private openCertificateOf(id: string): void {
    this.under = this.below;
    this.certificates.see(id, this.t('academy.certificate'));
  }

  /** What `article-id` says is what is open. */
  private followArticle(): void {
    const articleId = this.articleId?.trim() || undefined;
    if (this.api === undefined || articleId === this.reader.open?.id) return;
    if (articleId === undefined) this.reader.close();
    else this.reader.read(this.pressed?.id === articleId ? this.pressed : { id: articleId });
    this.pressed = undefined;
  }

  /** Reads the topic of an article that is read outside a course, unless the page under it has it already. */
  private followTopic(): void {
    const [{ api }, { open, section }] = [this, this.reader];
    if (api === undefined || open === undefined || section === null || this.isWaitingForCourse || this.walkOf(open.id) !== undefined) {
      this.moreRead.drop();
      this.more = undefined;
    } else if (this.listed(open.id) === undefined && (this.more?.articleId !== open.id || this.more.language !== this.readingLanguage)) {
      const [articleId, language] = [open.id, this.readingLanguage];
      this.more = { articleId, language, content: this.more?.articleId === articleId ? this.more.content : LOADING };
      void this.moreRead.of(readSection(api, section.id, language)).then((content) => {
        if (content !== undefined) this.more = { articleId, language, content };
      });
    }
  }

  /** The topic on screen under the article, when it has it. */
  private listed(articleId: string): AcademySection | undefined {
    const { list } = this;
    return list?.kind === 'section' && list.content.kind === 'ready' && hasArticle(list.content.value, articleId) ? list.content.value : undefined;
  }

  /** The open course, when the article is one of its steps. */
  private walkOf(articleId: string): Walk | undefined {
    if (this.course?.content.kind !== 'ready') return undefined;
    const course = this.course.content.value;
    const at = course.articles.findIndex(({ id }) => id === articleId);
    return at === -1 ? undefined : { course, at };
  }

  /** An article opened with its course, which has not come yet: what goes around it is not known. */
  private get isWaitingForCourse(): boolean {
    return this.reader.open !== undefined && this.course?.content.kind === 'loading';
  }

  private announcePlace(): void {
    const { place } = this;
    if (isSamePlace(place, this.toldPlace)) return;
    this.toldPlace = place;
    this.emit<AcademyPlaceDetail>('tasuke:place-changed', { place });
  }

  private announceArticle(): void {
    const [last, articleId] = [this.announced, this.reader.open?.id];
    if (articleId === last) return;
    this.announced = articleId;
    if (last !== undefined) this.emit<ArticleReadDetail>('tasuke:article-closed', { articleId: last });
    if (articleId !== undefined) this.emit<ArticleReadDetail>('tasuke:article-opened', { articleId });
  }

  /**
   * Focus follows the customer: to the title of what they open, and back to what they had pressed when they leave it. When it is the page of the product that moves them, only a focus that
   * was inside the element, and so would be lost, is moved.
   */
  private moveFocus(): void {
    const [from, to, active, moved, chosen] = [this.last, this.whereabouts, this.active, this.moved, this.chosen];
    this.last = to;
    this.moved = false;
    this.chosen = false;
    if (chosen) return this.renderRoot.querySelector('h2')?.focus();
    if (from === undefined || isSame(from, to)) return;
    const back = DEPTH[to.kind] < DEPTH[from.kind];
    if (!moved && !back && from.kind !== to.kind) this.origins.set(to.kind, active);
    if (!moved && active === null) return;
    const origin = back ? this.originOf(from) : undefined;
    const target = origin?.isConnected === true ? origin : (this.renderRoot.querySelector('h2') ?? this.renderRoot.querySelector('[part~="back"]'));
    (target as HTMLElement | null)?.focus();
  }

  /** What the customer had pressed to be there. In a course they go on from one article to the next, so it is the row of the one they leave. */
  private originOf({ kind, id }: Place): Element | null | undefined {
    const rows = (attribute: 'article' | 'course'): HTMLElement | undefined => [...this.renderRoot.querySelectorAll<HTMLElement>(`[data-${attribute}]`)].find((row) => row.dataset[attribute] === id);
    // The same in a path, from whose next course they may have gone on.
    if (kind === 'course' && this.learningPath !== undefined) return rows('course');
    if (kind === 'article' && this.course !== undefined) return rows('article');
    return this.origins.get(kind);
  }

  private get whereabouts(): Place {
    const { open } = this.certificates;
    return open === undefined ? this.below : { kind: 'certificate', id: open.id };
  }

  /** The same, whatever certificate is open. */
  private get below(): Place {
    if (this.exams.open !== undefined) return { kind: 'exam', id: this.exams.open.id };
    if (this.reader.open !== undefined) return { kind: 'article', id: this.reader.open.id };
    if (this.course !== undefined) return { kind: 'course', id: this.course.id };
    if (this.learningPath !== undefined) return { kind: 'path', id: this.learningPath.id };
    return this.list === undefined ? { kind: 'home', id: '' } : { kind: 'list', id: this.list.id };
  }

  private loadHome(): Promise<void> {
    this.home = LOADING;
    return this.readHome();
  }

  /** Reads the home. One that was read already stays as it is until the answer comes, and when none does. */
  private async readHome(): Promise<void> {
    if (this.api === undefined) return;
    const home = await this.homeRead.of(readAcademy(this.api, this.readingLanguage));
    if (home === undefined) return;
    if (this.home.kind !== 'ready') this.home = home;
    else if (home.kind === 'ready') this.home = { ...home, value: { ...home.value, courses: inPlace(home.value.courses, this.home.value.courses), learningPaths: inPlace(home.value.learningPaths, this.home.value.learningPaths) } };
  }

  /** To a page of the menu; none is the home. What was searched for goes. The one they are in is not read again, unless it could not be read. */
  private goTo(list: OpenListed | undefined): void {
    const { list: last } = this;
    this.fold();
    this.chosen = true;
    this.requestUpdate(); // its title gets the focus also when nothing else changes
    if (list === undefined || isFromHome(list)) {
      this.closeList();
      this.list = list;
    } else if (last === undefined || isFromHome(last) || last.id !== list.id || last.content.kind === 'error') this.loadList(list);
  }

  /** The menu and the search as they were at first. */
  private fold(): void {
    this.menuOpen = false;
    this.searchOpen = false;
    this.words = '';
    this.forgetSearch();
  }

  private toggleMenu(): void {
    this.menuOpen = !this.menuOpen;
  }

  /** Escape folds the menu, or the steps of a lesson, and nothing around the academy: the button that opened it gets the focus back. */
  private leaveMenu(event: KeyboardEvent): void {
    if (event.key !== 'Escape' || (!this.menuOpen && !this.stepsOpen)) return;
    event.stopPropagation();
    this.renderRoot.querySelector<HTMLElement>(this.stepsOpen ? '[part~="steps-button"]' : '[part~="menu-button"]')?.focus();
    this.menuOpen = false;
    this.stepsOpen = false;
  }

  private async toggleSearch(): Promise<void> {
    const open = !this.isSearching;
    this.fold();
    this.searchOpen = open;
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>(open ? '[part~="search-field"]' : '[part~="search-button"]')?.focus();
  }

  private loadList(list: OpenToRead): void {
    this.peopleRead.drop();
    this.closeRows();
    this.list = { ...list, content: LOADING };
    void this.readList().then(() => this.openFirst());
  }

  /** Reads what is open in place of the home, as `readHome` does. */
  private async readList(): Promise<void> {
    const { api, list } = this;
    if (api === undefined || list === undefined || isFromHome(list)) return;
    const next = await this.readAgain(api, list);
    const now = this.list;
    if (next === undefined || (next.content.kind !== 'ready' && now !== undefined && !isFromHome(now) && now.content.kind === 'ready')) return;
    this.peopleRead.drop(); // a page on its way goes under a list that is no longer there
    this.list = next;
  }

  private async readAgain(api: WidgetApi, list: OpenToRead): Promise<OpenToRead | undefined> {
    if (list.kind === 'section') return withContent(list, await this.listRead.of(readSection(api, list.id, this.readingLanguage)));
    if (list.kind === 'people') return withContent(list, await this.listRead.of(readCompanyPeople(api).then(startOf)));
    if (list.kind === 'subjects') return withContent(list, await this.listRead.of(readCompanySubjects(api, this.readingLanguage)));
    const certificates = withContent(list, await this.listRead.of(readCertificates(api)));
    if (certificates?.kind === 'certificates' && certificates.content.kind === 'ready') this.earned = certificates.content.value.items;
    return certificates;
  }

  private morePeople(): void {
    const { api, list } = this;
    if (api === undefined || list?.kind !== 'people' || list.content.kind !== 'ready') return;
    void seeMore({ host: this, read: this.peopleRead, people: list.content.value, ask: (cursor) => readCompanyPeople(api, cursor), show: (content) => (this.list = { ...list, content }) });
  }

  private closeList(): void {
    this.closeRows();
    this.listRead.drop();
    this.peopleRead.drop();
    this.list = undefined;
  }

  private openPath({ id, title, language }: AcademyLearningPathSummary, origin: Element): void {
    this.origins.set('path', origin);
    this.moved = true;
    this.learningPath = { id, title, language, content: LOADING };
    void this.readPath();
  }

  /** Reads the path that is open, as `readCourse` does. */
  private async readPath(): Promise<void> {
    const { api, learningPath } = this;
    if (api === undefined || learningPath === undefined) return;
    const content = await this.pathRead.of(readLearningPath(api, learningPath.id, this.readingLanguage));
    if (content === undefined || (content.kind !== 'ready' && this.learningPath?.content.kind === 'ready')) return;
    const named = content.kind === 'ready' ? { title: content.value.title, language: content.value.language } : {};
    this.learningPath = { ...learningPath, ...named, content };
  }

  private retryPath(path: OpenPath): void {
    this.learningPath = { ...path, content: LOADING };
    void this.readPath();
  }

  private closePath(): void {
    this.pathRead.drop();
    this.learningPath = undefined;
  }

  private leavePath(): void {
    this.closePath();
    this.moved = true;
  }

  /** A course over the page it was pressed in. The home has the one they go on with whole; the others are read. */
  private openCourse({ id, title, language }: Pick<AcademyCourseSummary, 'id' | 'title' | 'language'>, origin: Element | null, content: Read<AcademyCourse> = LOADING, goOn = false): void {
    this.origins.set('course', origin);
    this.moved = true;
    this.course = { id, title, language, content };
    if (content.kind !== 'ready') void this.readCourse(goOn);
  }

  /** On with a course from its next step, which opens over it: they go back from there to the course. */
  private goOn(course: AcademyCourse, origin: Element): void {
    this.openCourse(course, origin, { kind: 'ready', value: course });
    this.goFrom(course);
  }

  /** The same with one of which only its summary is here: it is read first, and leaving it meanwhile leaves it. */
  private goOnWith(course: AcademyCourseSummary, origin: Element): void {
    const current = this.home.kind === 'ready' ? this.home.value.current : null;
    if (current?.id === course.id) this.goOn(current, origin);
    else this.openCourse(course, origin, LOADING, true);
  }

  /** The next step of the course that is open. */
  private goFrom(course: AcademyCourse): void {
    const next = nextOf(course.articles, -1);
    if (next !== undefined) this.openArticle(next);
    else this.openExam(course);
  }

  /** Reads the course that is open, as `readHome` does. */
  private async readCourse(goOn = false): Promise<void> {
    const { api, course } = this;
    if (api === undefined || course === undefined) return;
    const content = await this.courseRead.of(readCourse(api, course.id, this.readingLanguage));
    if (content === undefined || (content.kind !== 'ready' && this.course?.content.kind === 'ready')) return;
    const named = content.kind === 'ready' ? { title: content.value.title, language: content.value.language } : {};
    const held = this.shadowRoot?.activeElement;
    this.course = { ...course, ...named, content };
    if (goOn && content.kind === 'ready') return this.goFrom(content.value);
    await this.updateComplete;
    if (held?.isConnected === false) this.renderRoot.querySelector('h2')?.focus(); // a finished course has its title in the page, and one still being read in the cover
  }

  /** Asks for it again, after a failure. */
  private retryCourse(course: OpenCourse): void {
    this.course = { ...course, content: LOADING };
    void this.readCourse();
  }

  private closeCourse(): void {
    this.courseRead.drop();
    this.course = undefined;
  }

  private leaveCourse(): void {
    this.closeCourse();
    this.moved = true;
  }

  private closeRows(): void {
    this.person.close();
    this.subject.close();
  }

  /** Whether the list of «Avance de tu empresa» and what a row opens fit side by side: the layout says it, so that the width is told in one place. */
  private beside(): boolean {
    const panes = this.renderRoot.querySelector('.company-panes');
    return panes !== null && window.getComputedStyle(panes).getPropertyValue('--_beside').trim() === '1';
  }

  /** Where both fit, the first row is open once the list is read, and the focus stays where it is. */
  private async openFirst(): Promise<void> {
    await this.updateComplete;
    const { list, person, subject } = this;
    if (list === undefined || !isOfCompany(list) || list.content.kind !== 'ready' || person.open !== undefined || subject.open !== undefined || !this.beside()) return;
    if (list.kind === 'people') {
      const [first] = list.content.value.items;
      if (first !== undefined) person.see(first);
    } else {
      const first = firstOf(list.content.value.items);
      if (first !== undefined) subject.see(first);
    }
  }

  /**
   * A row was pressed: it opens, and where the two do not fit, pressing the open one closes it. One that is no longer there is still listed, so leaving it reads the list again, under what was
   * pressed.
   */
  private async seeRow<R extends { readonly id: string }, T>(viewer: { readonly open: OpenRow<R, T> | undefined; see(row: R): void; close(): void }, row: R, origin: Element): Promise<void> {
    const { open } = viewer;
    const same = open?.row.id === row.id;
    const beside = this.beside();
    if (same && beside) return;
    if (same) viewer.close();
    else viewer.see(row);
    if (open?.content.kind === 'error' && isGone(open.content.reason)) void this.readWithout();
    if (beside) return;
    await this.updateComplete;
    origin.scrollIntoView?.({ block: 'nearest' });
  }

  /** Reads the list again; a focus on a row that went with it goes to the title. */
  private async readWithout(): Promise<void> {
    const held = this.shadowRoot?.activeElement;
    await this.readList();
    await this.updateComplete;
    if (held?.isConnected === false) this.renderRoot.querySelector('h2')?.focus();
  }

  /** The progress of the company is no longer shown to them: the page says so in place of the list. */
  private async refused(content: Unread): Promise<void> {
    const { list } = this;
    if (list === undefined || !isOfCompany(list)) return;
    const held = this.shadowRoot?.activeElement;
    this.closeRows();
    this.list = { ...list, content };
    await this.updateComplete;
    if (held?.isConnected === false) this.renderRoot.querySelector('h2')?.focus();
  }

  private openArticle(article: ArticleToOpen, origin?: Element): void {
    this.stepsOpen = false;
    this.origins.set('article', origin ?? null);
    this.moved = true;
    this.pressed = article;
    this.articleId = article.id;
  }

  private closeArticle(): void {
    this.stepsOpen = false;
    this.articleId = undefined;
    this.moved = true;
  }

  /** «Academia», the first crumb: the home, however the customer got where they are. */
  private goHome(): void {
    const onHome = this.list === undefined && this.results === undefined;
    this.articleId = undefined;
    this.closeCourse();
    this.closePath();
    if (onHome) this.moved = true;
    else this.goTo(undefined);
  }

  /** To a page of the menu, which a portal also has over what is open. */
  private leaveTo(list: OpenListed | undefined): void {
    if (this.certificates.open !== undefined) this.closeCertificate();
    this.articleId = undefined;
    this.closeCourse();
    this.closePath();
    this.goTo(list);
  }

  /** To the page of a topic, from an article. */
  private seeTopic(section: Pick<AcademySectionSummary, 'id' | 'label'>): void {
    this.articleId = undefined;
    this.closeCourse();
    this.closePath();
    this.goTo(topicOf(section));
  }

  private openExam({ id, title, language }: ArticleToRead, origin?: Element): void {
    this.origins.set('exam', origin ?? null);
    this.moved = true;
    this.exams.take({ id, title: title ?? '', language });
  }

  private closeExam(): void {
    this.exams.close();
    this.moved = true;
  }

  private seeCertificate(id: string, title: string, origin: Element, toShare = false): void {
    this.origins.set('certificate', origin);
    this.moved = true;
    this.under = this.below;
    this.certificates.see(id, title, toShare);
  }

  private closeCertificate(): void {
    const [{ open }, { list }] = [this.certificates, this];
    if (open?.content.kind === 'ready') {
      // It may have been annulled, made public or given another name since the list was read.
      const { id, annulledAt, name, publicLink, design, brand } = open.content.value;
      this.earned = this.earned.map((item) => (item.id === id ? { ...item, annulledAt, name, publicLink, design, brand } : item));
      if (list?.kind === 'certificates' && list.content.kind === 'ready') this.list = { ...list, content: { kind: 'ready', value: { items: this.earned } } };
    }
    this.certificates.close();
    this.moved = true;
  }

  /** The customer passed the exam of an article, which completes it, or that of a course. Unless what is open said so already, every list says it from its next read. */
  private examPassed({ id, passedAt }: CustomerExam): void {
    const exam = this.offered(id);
    if (passedAt === null || (exam !== null && exam.passedAt !== null)) return;
    if (this.reader.open?.id === id && exam !== null) {
      this.reader.exam = { ...exam, passedAt };
      this.reader.completion = { completedAt: passedAt, updated: false };
      this.requestUpdate();
    }
    this.readLists();
  }

  /** What the open article, or the open course, says of its exam. */
  private offered(id: string): OfferedExam | null {
    const { reader, course } = this;
    if (reader.open?.id === id) return reader.exam;
    return course?.id === id && course.content.kind === 'ready' ? course.content.value.exam : null;
  }

  private readLists(): void {
    void this.readHome();
    void this.readList();
    void this.readCourse();
    void this.readPath(); // a finished course may finish it (ADR-0177 §3)
    void this.searchAgain();
  }

  /** «Marcar como leído» (ADR-0170 §5): the customer completed the publication they read. Every list says it from its next read. */
  private async complete(articleId: string, number: number): Promise<void> {
    const { api } = this;
    if (api === undefined || (this.completing?.articleId === articleId && this.completing.reason === undefined)) return;
    this.completing = { articleId };
    const language = this.reader.open?.id === articleId ? this.reader.open.language : undefined;
    const answer = await settled(completeArticle(api, articleId, number, language));
    if (api !== this.api) return;
    const waiting = this.completing?.articleId === articleId;
    if (answer.kind !== 'ready') {
      if (waiting && answer.kind === 'error') this.completing = { articleId, reason: answer.reason };
      return;
    }
    if (waiting) this.completing = undefined;
    this.readLists();
    if (!answer.value.updated) this.markCompleted(articleId, answer.value);
    if (this.reader.open?.id !== articleId) return; // the customer went on
    // The button goes: the focus it had, or would have (Safari gives none to a button that is clicked), stays with what says it is done, or goes to the title of what there is to read.
    const held = this.shadowRoot?.activeElement?.matches('[part~="complete"]') ?? document.activeElement === document.body;
    const { updated } = answer.value;
    if (updated) void this.reader.retry(); // it was published again while it was open: what changed is not on screen
    else this.reader.completion = answer.value;
    const walk = this.walkOf(articleId);
    // In a course, completing an article is going on to the next step.
    if (!updated && walk !== undefined && this.exams.open === undefined && this.certificates.open === undefined) return this.stepOn(walk.course, walk.at);
    this.requestUpdate();
    await this.updateComplete;
    if (held) this.renderRoot.querySelector<HTMLElement>(updated ? 'h2' : '[part~="completed"]')?.focus();
  }

  /** The open course knows at once what was completed, so the next step is not one they have just taken; its next read says the rest. */
  private markCompleted(articleId: string, completion: AcademyArticle['completion']): void {
    const { course } = this;
    if (course?.content.kind !== 'ready' || !course.content.value.articles.some((article) => article.id === articleId && article.completion === null)) return;
    const { value } = course.content;
    const articles = value.articles.map((article) => (article.id === articleId ? { ...article, completion } : article));
    const sections = value.sections.map((section) => (section.articleIds.includes(articleId) ? { ...section, completedCount: section.completedCount + 1 } : section));
    this.course = { ...course, content: { kind: 'ready', value: { ...value, articles, sections, completedCount: value.completedCount + 1 } } };
  }

  /** The next step from the article at `at`: the next one that is not completed, or else the exam of the course; after the last one, the page of the course, which says it is finished. */
  private stepOn(course: AcademyCourse, at: number, origin: Element | null = null): void {
    const next = course.finishedAt === null ? nextOf(course.articles, at) : undefined;
    if (next !== undefined) this.openArticle(next);
    else if (course.finishedAt === null && isDue(course.exam)) this.openCourseExam(course, origin);
    else if (this.onwardInPath(course) !== undefined) this.goOnInPath(course);
    else this.closeArticle();
  }

  /** Where the path of a finished course goes from it: its next course that is not finished, or none, which is its end. */
  private onwardInPath({ id, finishedAt }: Pick<AcademyCourse, 'id' | 'finishedAt'>): { readonly path: AcademyLearningPath; readonly next: AcademyCourseSummary | undefined } | undefined {
    if (finishedAt === null || this.learningPath?.content.kind !== 'ready') return undefined;
    const path = this.learningPath.content.value;
    const at = path.courses.findIndex((course) => course.id === id);
    if (at === -1) return undefined;
    return { path, next: [...path.courses.slice(at + 1), ...path.courses.slice(0, at)].find((course) => course.finishedAt === null) };
  }

  /** To the next course of the path, or back to the page of the path. */
  private goOnInPath(course: AcademyCourse): void {
    const next = this.onwardInPath(course)?.next;
    this.certificates.close();
    this.exams.close();
    this.articleId = undefined;
    this.reader.close();
    if (next === undefined) this.leaveCourse();
    else this.openCourse(next, null);
  }

  /** What follows a finished course of a path: its next course, or that the path is finished, with its certificate (ADR-0177 §4). Parts `next-course`, `course-done` and `to-path`. */
  private renderOnwardInPath(course: AcademyCourse, weight: 'action' | 'secondary'): TemplateResult | typeof nothing {
    const onward = this.onwardInPath(course);
    if (onward === undefined) return nothing;
    const { path, next } = onward;
    if (next !== undefined) {
      return html`<button type="button" class=${weight} part="next-course" @click=${() => this.goOnInPath(course)}><span>${this.t('academy.nextPathCourse')}: <span lang=${next.language}>${next.title}</span></span></button>`;
    }
    return html`<p class="course-done" part="course-done" role="status">${withTitle(this, 'academy.learningPathDone', 'path', path.title, path.language)}</p>
      ${path.givesCertificate
        ? renderSeeCertificate(this, weight, (origin) => this.seeCertificate(path.id, path.title, origin), 'academy.seePathCertificate')
        : html`<button type="button" class=${weight} part="to-path" @click=${() => this.goOnInPath(course)}>${this.t('academy.backToPath')}</button>`}`;
  }

  private write(words: string): void {
    this.words = words;
    clearTimeout(this.timer);
    const wanted = words.trim();
    if (wanted.length < MIN_WORDS) this.forgetSearch();
    else if (wanted !== this.searched) this.timer = setTimeout(() => void this.search(), PAUSE_MS);
  }

  private forgetSearch(): void {
    clearTimeout(this.timer);
    this.searchRead.drop();
    this.searched = '';
    this.results = undefined;
  }

  private async search(): Promise<void> {
    clearTimeout(this.timer);
    const [api, words] = [this.api, this.words.trim()];
    if (api === undefined || words.length < MIN_WORDS) return;
    this.searched = words;
    if (this.results?.kind !== 'ready') this.results = LOADING; // what was found stays until the next answer
    this.results = (await this.look(api, words)) ?? this.results;
  }

  /** What was found, as it is now; what is there stays when it cannot be read. */
  private async searchAgain(): Promise<void> {
    if (this.api === undefined || this.results?.kind !== 'ready') return;
    const results = await this.look(this.api, this.searched);
    if (results?.kind === 'ready') this.results = results;
  }

  private look(api: WidgetApi, words: string): Promise<Read<Found> | undefined> {
    const find = (each: string) => searchAcademy(api, each, this.readingLanguage);
    const answer = async (): Promise<Found> => {
      const { items, courses = [] } = await find(words); // an API before ADR-0187 looks for no courses
      if (!this.isCover) return { words, items };
      if (items.length + courses.length > 0) return { words, items, courses };
      return { words, items, apart: await lookApart(words, async (word) => (await find(word)).items) };
    };
    return this.searchRead.of(answer());
  }

  private submit(): void {
    if (this.words.trim() !== this.searched || this.results?.kind === 'error') void this.search();
  }

  /** What was pressed in the search goes with it: the focus stays in the field. */
  private focusField(): void {
    this.renderRoot.querySelector<HTMLElement>('[part~="search-field"]')?.focus();
  }

  /** On a phone, whether the search shows: also with words in it that were written while the academy was wider. */
  private get isSearching(): boolean {
    return this.searchOpen || this.words !== '';
  }

  override render(): TemplateResult {
    if (this.isCover) return this.renderCover();
    return html`${this.api === undefined ? nothing : html`<div class="tools">${renderTextSize(this)}</div>`}${cache(this.renderView())}`;
  }

  private get isCover(): boolean {
    return this.layout === COVER;
  }

  get countsSteps(): boolean {
    return this.isCover;
  }

  get tellsKinds(): boolean {
    return this.isCover;
  }

  get writesVideos(): boolean {
    return this.isCover;
  }

  /** The page of a portal: the brand and the menu in one line, and what they opened under it. */
  private renderCover(): TemplateResult {
    const { kind } = this.whereabouts;
    const home = this.home.kind === 'ready' ? this.home.value : undefined;
    const { name, first, last } = home === undefined ? { name: this.t('academy.title'), first: [], last: [] } : this.menuOf(home, (kind === 'home' || kind === 'list') && answeredOf(this.results) === undefined);
    const { open: exam } = this.exams;
    const asks = kind === 'exam' && exam?.asking === true && exam.content.kind === 'ready' ? renderCoverExam(this, this.exams, exam, exam.content.value, () => this.closeExam()) : nothing;
    const joined = asks !== nothing || kind === 'course' || kind === 'path' || (kind === 'home' && answeredOf(this.results) === undefined);
    const pages = [...first, ...last];
    const { open: article } = this.reader;
    const inLesson = kind === 'exam' ? exam?.asking === true : kind === 'article' && article !== undefined && this.walkOf(article.id) !== undefined;
    const brand = { name, isThere: this.querySelector(':scope > [slot="brand"]') !== null, home: () => this.leaveTo(undefined), changed: () => this.requestUpdate() };
    const elsewhere = (event: Event): void => {
      if (this.menuOpen && !isInOptions(event)) this.menuOpen = false;
    };
    return html`<div class=${classMap({ cover: true, joined, 'in-lesson': inLesson })} @keydown=${(event: KeyboardEvent) => this.leaveMenu(event)} @pointerdown=${elsewhere} @focusin=${elsewhere}>
      <div class="cover-top">${renderCoverBrand(this, brand)} ${renderCoverMenu(name, pages)} ${renderCoverOptions(this, this.menuOpen, () => this.toggleMenu(), renderTextSize(this))}</div>
      ${asks}
      <div class="cover-page">${cache(this.renderView())}</div>
      ${inLesson ? nothing : renderPageTabs(name, pages)}
    </div>`;
  }

  /** What the band of the home has beside its question: the course to go on with, or what the page around the academy puts there. */
  private renderBeside({ current }: Academy): TemplateResult {
    if (current === null) return renderCoverSlot();
    return renderCoverCourse(this, current, { goOn: (origin) => this.goOn(current, origin), see: (origin) => this.seeWhole(current, origin) });
  }

  /** From anywhere to the page of a course that was read already. */
  private seeWhole(course: AcademyCourse, origin: Element): void {
    this.certificates.close();
    this.exams.close();
    this.articleId = undefined;
    this.openCourse(course, origin, { kind: 'ready', value: course });
    this.chosen = true;
  }

  private renderView(): TemplateResult {
    if (this.api === undefined) return renderState<AcademyKey>(this, { kind: 'error', textKey: this.configError });
    if (this.certificates.open !== undefined) return this.renderCertificate(this.certificates.open);
    if (this.exams.open !== undefined) return this.renderExam(this.exams.open);
    if (this.reader.open !== undefined) return this.renderArticle(this.isWaitingForCourse ? { ...this.reader.open, body: LOADING } : this.reader.open);
    if (this.course !== undefined) return this.renderCourse(this.course);
    if (this.learningPath !== undefined) return this.renderPath(this.learningPath);
    const { home } = this;
    if (home.kind !== 'ready') {
      const state =
        home.kind === 'loading'
          ? renderState<AcademyKey>(this, { kind: 'loading', shape: 'list' })
          : renderState<AcademyKey>(this, { kind: 'error', textKey: home.reason, retry: () => void askAgain(this, 'h2', () => this.loadHome()) });
      return this.isCover ? renderCoverWaiting(state) : state;
    }
    return isEmpty(home.value) && home.value.certificateCount === 0 ? this.renderNothing(home.value) : this.renderPage(home.value);
  }

  /** With nothing to read, nor a certificate of what there was, there is nowhere to go. */
  private renderNothing({ name }: Academy): TemplateResult {
    if (this.isCover) return html`${renderCoverPage(this.renderHead(name ?? this.t('academy.title')), this.renderEmpty(), { band: true, beside: renderCoverSlot() })} ${renderCoverFoot(nothing)}`;
    return html`<div class="view">${this.renderHead(name ?? this.t('academy.title'))} ${this.renderEmpty()}</div>`;
  }

  private renderEmpty(): TemplateResult {
    return renderState<AcademyKey>(this, { kind: 'empty', titleKey: 'academy.emptyTitle', textKey: 'academy.emptyText' });
  }

  /** The menu, beside the page they are in, or beside what they searched for, which goes over it. */
  private renderPage(home: Academy): TemplateResult {
    const { list, isSearching } = this;
    const [found, searchable] = [answeredOf(this.results), !isEmpty(home)];
    const head = found === undefined ? this.renderPageHead(searchable) : this.renderFoundHead(found);
    // §10: the company has its list and what is open in it where the menu and the search were. Whoever has words in the field keeps both.
    const alone = list !== undefined && isOfCompany(list) && found === undefined && this.words === '';
    // The title of the home asks what the field answers; that of another page is of what is under it, but in a portal, where both are in the band over it.
    const asks = found === undefined && (list === undefined || this.isCover);
    const toggleSearch = (): void => void this.toggleSearch();
    const search = searchable
      ? renderSearch(this, {
          words: this.words,
          results: this.results,
          open: isSearching || this.isCover,
          aside: list !== undefined && (list.kind === 'certificates' || isOfCompany(list)),
          hint: this.isCover ? 'academy.searchExample' : 'academy.search',
          write: (words) => this.write(words),
          submit: () => this.submit(),
          clear: () => {
            this.write('');
            this.focusField();
          },
        })
      : nothing;
    // One template for both orders: another one would draw the search again, and the field would lose the focus.
    const top = html`${asks ? head : nothing} ${search} ${asks ? nothing : head}`;
    const content =
      found === undefined
        ? this.renderContent(home)
        : found.kind === 'ready' && found.value.apart !== undefined
        ? renderNothingFound(this, found.value.apart, home.sections, { ...this.foundWays(home), seeTopic: (section) => this.goTo(topicOf(section)), elsewhere: this.hasElsewhere })
        : found.kind === 'ready' && found.value.courses !== undefined
        ? renderCoverFound(this, found.value, this.foundWays(home))
        : renderFound(this, found, {
            open: (article, row) => this.openFound(article, row),
            retry: () => {
              this.focusField();
              void this.search();
            },
          });
    if (this.isCover) {
      const band = list === undefined && found === undefined;
      return html`${renderCoverPage(top, html`${content}`, { band, beside: band ? this.renderBeside(home) : nothing })} ${renderCoverFoot(list !== undefined && this.isOwnPage(list) && found === undefined ? html`${this.renderNote()}<p class="note">${this.t('academy.completeNote')}</p>` : this.renderNote())}`;
    }
    return html`<div class=${alone ? 'academy alone' : 'academy'} @keydown=${(event: KeyboardEvent) => this.leaveMenu(event)}>
      ${renderMenuBar(this, {
        current: found === undefined ? this.nameOf(list) : undefined,
        open: this.menuOpen,
        toggle: () => this.toggleMenu(),
        search: searchable ? { open: isSearching, toggle: toggleSearch } : undefined,
      })}
      ${renderMenu(this, this.menuOf(home, found === undefined), this.menuOpen)}
      <div class="page" part="page">${top} ${content}</div>
    </div>`;
  }

  /** The page around has somewhere else to go. */
  private get hasElsewhere(): boolean {
    return this.querySelector(`[slot="${ELSEWHERE}"]`) !== null;
  }

  private foundWays({ current, sections }: Academy): FoundWays {
    return {
      open: (article, row) => this.openFound(article, row),
      seeCourse: (course, origin) => this.openCourse(course, origin),
      seeTopics: sections.length === 0 ? undefined : () => void this.seeTopics(),
      mine: current?.id,
      elsewhere: this.hasElsewhere ? html`<slot name=${ELSEWHERE}></slot>` : nothing,
    };
  }

  /** An article that was found: where its video says what was looked for, it starts there. */
  private openFound({ moment, ...article }: FoundArticle, row: Element): void {
    this.openArticle(moment ? { ...article, startsAt: moment.seconds } : article, row);
  }

  /** From what was found to what there is by topic, in the home. */
  private async seeTopics(): Promise<void> {
    this.goHome();
    await this.updateComplete;
    this.renderRoot.querySelector<HTMLElement>(`#${TOPICS_TITLE}`)?.focus();
  }

  /** The page of the menu that what is open is in: a path, a course, or the page it was opened from. */
  private sectionOf(): OpenListed | undefined {
    if (answeredOf(this.results) !== undefined && this.whereabouts.kind !== 'article') return undefined;
    if (this.learningPath !== undefined) return LEARNING_PATHS;
    return this.course === undefined ? this.list : COURSES;
  }

  /** What the academy has. `onPage`: one of its pages is on screen, and not what a search found. */
  private menuOf({ name, courses, learningPaths, sections, certificateCount, companyProgress }: Academy, onPage: boolean): AcademyMenu {
    const page = (list: OpenListed | undefined, more: Pick<MenuPage, 'icon' | 'count' | 'part' | 'short'>): MenuPage => ({
      ...more,
      name: this.nameOf(list),
      current: onPage && list?.id === this.list?.id,
      within: !onPage && list !== undefined && list.id === this.sectionOf()?.id,
      go: () => this.leaveTo(list),
    });
    const anything = courses.length + sections.length > 0;
    return {
      name: name ?? this.t('academy.title'),
      first: [
        page(undefined, { icon: house('') }),
        ...(courses.length === 0 ? [] : [page(COURSES, { icon: steps(''), count: courses.length })]),
        // ADR-0177 §4: only when one is published.
        ...(learningPaths.length === 0 ? [] : [page(LEARNING_PATHS, { icon: route(''), count: learningPaths.length })]),
      ],
      topics: sections.map((section) => page(topicOf(section), { count: section.articleCount })),
      last: [
        // ADR-0170 §8: once there is one, whatever is published.
        ...this.menuOfOwn(courses.length + learningPaths.length + certificateCount > 0, certificateCount).map((more) => page(CERTIFICATES, more)),
        // §10: for whoever follows the training of their company, where their product shows it.
        ...(companyProgress && anything ? [page(companyBy('people'), { short: this.t('academy.companyTab'), icon: building(''), part: 'company-progress' })] : []),
      ],
    };
  }

  /** What the customer has: in a portal «Mi avance» (ADR-0186), and inside a product «Mis certificados», once there is one. */
  private menuOfOwn(anything: boolean, count: number): ReadonlyArray<Pick<MenuPage, 'icon' | 'count' | 'part'>> {
    if (this.isCover) return anything ? [{ icon: award(''), part: 'my-progress' }] : [];
    return count === 0 ? [] : [{ icon: award(''), count, part: 'my-certificates' }];
  }

  private nameOf(list: OpenListed | undefined): string {
    if (list === undefined) return this.t('academy.home');
    if (list.kind === 'courses') return this.t('academy.courses');
    if (list.kind === 'paths') return this.t('academy.learningPaths');
    if (list.kind === 'section') return this.labelOf(list) ?? this.t('academy.other');
    if (list.kind === 'certificates') return this.t(this.isCover ? 'academy.myProgress' : 'academy.myCertificates');
    return this.t('academy.companyProgress');
  }

  /** One that was opened by its id has the name that the home has for it. */
  private labelOf({ id, label }: OpenSection): string | null {
    return label ?? (this.home.kind === 'ready' ? (this.home.value.sections.find((section) => section.id === id)?.label ?? null) : null);
  }

  private renderPageHead(searchable: boolean): TemplateResult {
    const { list } = this;
    if (list === undefined) return this.renderHead(searchable ? this.t('academy.homeTitle') : this.nameOf(list), this.isCover ? nothing : this.renderNote());
    if (isOfCompany(list)) return renderCompanyHead(this, { way: list.kind, content: list.content, home: () => this.goHome(), see: (way) => this.loadList(companyBy(way)) });
    return this.renderHead(this.nameOf(list), this.isOwnPage(list) ? this.aboutProgress() : this.aboutOf(list));
  }

  private isOwnPage(list: OpenListed): list is OpenCertificates {
    return this.isCover && list.kind === 'certificates';
  }

  private aboutProgress(): TemplateResult | typeof nothing {
    const said = this.home.kind === 'ready' ? sayProgress(this, this.home.value) : undefined;
    return said === undefined ? nothing : this.renderAbout(said);
  }

  private aboutOf(list: OpenSection | OpenCertificates | OpenFromHome): TemplateResult | typeof nothing {
    if (isFromHome(list) || list.content.kind !== 'ready') return nothing;
    if (list.kind === 'section') return this.renderAbout(topicProgress(this, list.content.value));
    return mayBeShared(list.content.value.items) ? this.renderAbout(this.t('academy.certificatesAbout')) : nothing;
  }

  private renderFoundHead(found: Answered): TemplateResult | typeof nothing {
    if (found.kind === 'error') return nothing;
    if (found.value.apart !== undefined) return renderNothingHead(this, this.renderHead(foundTitle(this, found.value), this.renderAbout(this.t('academy.noneLooked'))));
    if (found.value.courses !== undefined) return html`<div class="found-head">${this.renderHead(foundTitle(this, found.value))}</div>`;
    if (found.value.items.length === 0) return nothing;
    return this.renderHead(foundTitle(this, found.value), this.renderAbout(this.t('academy.everywhere')));
  }

  private renderHead(title: string | TemplateResult, under: TemplateResult | typeof nothing = nothing): TemplateResult {
    return html`<header class="head" part="header">
      <h2 tabindex="-1">${title}</h2>
      ${under}
    </header>`;
  }

  private renderAbout(about: string): TemplateResult {
    return html`<p class="about" part="about">${about}</p>`;
  }

  /** ADR-0170 §10: at the foot of the menu, in the home for whoever has it folded, and over each article, since a link opens one before the menu is seen. */
  private renderNote(): TemplateResult {
    return html`<p class="note" part="note">${this.t('academy.note')}</p>`;
  }

  /** Over an article of a portal. `due`: a phone says there, and not at its foot, who sees that it was completed, always before anybody completes it (ADR-0170 §10). */
  private renderNotes(due: boolean): TemplateResult {
    return html`<div class="notes">${this.renderNote()} ${due ? html`<p class="note note-over" part="complete-note-over">${this.t('academy.completeNote')}</p>` : nothing}</div>`;
  }

  private renderContent(home: Academy): TemplateResult | typeof nothing {
    const { list } = this;
    if (list === undefined) {
      if (isEmpty(home)) return this.renderEmpty();
      const render = this.isCover ? renderCoverHome : renderHome;
      return render(this, home, {
        open: (article, origin) => this.openArticle(article, origin),
        goOn: (course, origin) => this.goOn(course, origin),
        seeTopic: (section) => this.goTo(topicOf(section)),
        seeCourse: (course, origin) => this.openCourse(course, origin),
        seeCourses: () => this.goTo(COURSES),
      });
    }
    if (list.kind === 'courses') return (this.isCover ? renderCoverCourses : renderCourses)(this, home.courses, (course, row) => this.openCourse(course, row));
    if (list.kind === 'paths') return renderLearningPaths(this, home.learningPaths, (path, row) => this.openPath(path, row));
    if (this.isOwnPage(list)) {
      return renderProgressPage(this, home, list.content, {
        goOn: (course, origin) => this.goOnWith(course, origin),
        seeCourse: (course, origin) => this.openCourse(course, origin),
        seeCourses: () => this.goTo(COURSES),
        seePath: (path, origin) => this.openPath(path, origin),
        seeCertificate: (id, title, origin) => this.seeCertificate(id, title, origin),
        askCertificates: () => this.loadList(list),
      });
    }
    return this.renderListContent(list);
  }

  private renderListContent(list: OpenToRead): TemplateResult {
    if (list.content.kind !== 'ready') return renderUnread(this, list.content, () => this.loadList(list));
    switch (list.kind) {
      case 'section':
        return renderTopic(this, list.content.value, this.nameOf(list), (article, row) => this.openArticle(article, row));
      case 'certificates':
        return renderCertificateList(this, list.content.value.items, {
          see: (id, title, origin) => this.seeCertificate(id, title, origin),
          share: (id, title, origin) => this.seeCertificate(id, title, origin, true),
        });
      case 'people':
        return renderCompanyPeople(this, list.content.value, this.person, { see: (person, row) => void this.seeRow(this.person, person, row), more: () => this.morePeople() });
      case 'subjects':
        return renderCompanySubjects(this, list.content.value, this.subject, (subject, row) => void this.seeRow(this.subject, subject, row));
    }
  }

  private renderPath(path: OpenPath): TemplateResult {
    const { content } = path;
    const crumbs = renderCrumbs(this, { home: () => this.goHome(), place: { name: this.t('academy.learningPaths'), go: () => this.leavePath() }, current: this.named(path) });
    const unread = content.kind === 'ready' ? undefined : renderUnread(this, content, () => this.retryPath(path));
    if (this.isCover) {
      const value = content.kind === 'ready' ? content.value : undefined;
      const start: Crumbs['start'] = { name: this.t('academy.learningPaths'), go: () => this.leaveTo(LEARNING_PATHS) };
      const band = renderPathBand(this, { crumbs: renderCrumbs(this, { home: () => this.goHome(), start, place: undefined, current: this.named(path) }), title: this.named(path) }, value);
      const steps = value === undefined ? undefined : html`<section part="learning-path-courses" aria-label=${value.title}>${renderPathSteps(this, value, this.pathWays(value), true)}</section>`;
      const receives = value?.givesCertificate === true ? receivesOfPath(this, value, this.receiverOf(value), this.pathWays(value).certificate) : nothing;
      return this.renderUnderBand(band, steps === undefined ? html`${unread}` : renderCourseLayout(steps, receives));
    }
    return html`<div class="view walk-view">
      ${crumbs} ${this.renderHead(this.named(path), renderLanguage(this, path.language))}
      ${content.kind === 'ready' ? renderPathWalk(this, content.value, this.receiverOf(content.value), this.renderNote(), this.pathWays(content.value)) : html`${this.renderNote()} ${unread}`}
    </div>`;
  }

  private pathWays(path: AcademyLearningPath): PathWays {
    return {
      open: (course, row) => this.openCourse(course, row),
      certificate: (origin) => this.seeCertificate(path.id, path.title, origin),
    };
  }

  private renderCourse(course: OpenCourse): TemplateResult {
    if (this.isCover) return this.renderCoursePage(course);
    const { learningPath: path } = this;
    const { content } = course;
    const place: Crumbs['place'] = path === undefined ? undefined : { name: path.title, language: path.language, go: () => this.leaveCourse() };
    const crumbs = renderCrumbs(this, { home: () => this.goHome(), place, current: this.named(course) });
    const of = path === undefined ? nothing : html`<p class="note" part="learning-path-note">${withTitle(this, 'academy.learningPathPart', 'path', path.title, path.language)}</p>`;
    const onward = content.kind === 'ready' ? this.renderOnwardInPath(content.value, 'action') : nothing;
    return html`<div class="view walk-view">
      ${crumbs} ${this.renderHead(this.named(course), renderLanguage(this, course.language))} ${of}
      ${content.kind === 'ready'
        ? renderWalk(this, content.value, this.receiverOf(content.value), this.renderNote(), this.walkWays(content.value), onward)
        : html`${this.renderNote()} ${renderUnread(this, content, () => this.retryCourse(course))}`}
    </div>`;
  }

  /** The page of a course in a portal: it starts from the page of the menu it is in, which its path is under when it was opened from one. */
  private renderCoursePage(course: OpenCourse): TemplateResult {
    const { learningPath: path } = this;
    const { content } = course;
    const start: Crumbs['start'] = path === undefined ? { name: this.t('academy.courses'), go: () => this.leaveTo(COURSES) } : { name: this.t('academy.learningPaths'), go: () => this.leaveTo(LEARNING_PATHS) };
    const place: Crumbs['place'] = path === undefined ? undefined : { name: path.title, language: path.language, go: () => this.leaveCourse() };
    const crumbs = renderCrumbs(this, { home: () => this.goHome(), start, place, current: this.named(course) });
    const value = content.kind === 'ready' ? content.value : undefined;
    if (value?.finishedAt != null) {
      const of = path === undefined ? nothing : html`<p class="note" part="learning-path-note">${withTitle(this, 'academy.learningPathPart', 'path', path.title, path.language)}</p>`;
      return html`${this.renderFinish(value, crumbs, of)} ${renderCoverFoot(this.renderNote())}`;
    }
    const band = renderCourseBand(this, { crumbs, title: this.named(course) }, value, (origin) => value !== undefined && this.goOnHere(value, origin));
    return this.renderUnderBand(band, content.kind === 'ready' ? renderCourseLayout(renderCourseList(this, content.value, this.folds, this.contentWays(content.value)), this.renderReceives(content.value)) : renderUnread(this, content, () => this.retryCourse(course)));
  }

  private renderUnderBand(band: TemplateResult, main: TemplateResult): TemplateResult {
    return html`<div class="page" part="page">
        ${band}
        <div class="cover-main" part="cover-main">${main}</div>
      </div>
      ${renderCoverFoot(this.renderNote())}`;
  }

  /** On from the page of a course, which stays under what opens. */
  private goOnHere(course: AcademyCourse, origin: Element): void {
    const next = nextOf(course.articles, -1);
    if (next === undefined) this.openExam(course, origin);
    else this.openArticle(next, origin);
  }

  private renderFinish(course: AcademyCourse, crumbs: TemplateResult, note: TemplateResult | typeof nothing): TemplateResult {
    const onward = this.onwardInPath(course);
    const path: Finish['path'] = note === nothing ? undefined : { note, next: onward?.next, goOn: () => this.goOnInPath(course), end: this.renderOnwardInPath(course, 'action') };
    const isAnnulled = this.earned.some(({ id, annulledAt }) => id === course.id && annulledAt !== null);
    const certificate: Finish['certificate'] = course.givesCertificate ? { sheet: isAnnulled ? nothing : renderSheetOf(this, course, this.receiverOf(course)), isReady: !isAnnulled, see: this.walkWays(course).certificate } : undefined;
    const steps = renderCourseList(this, course, this.folds, this.contentWays(course));
    return renderFinish(this, course, { crumbs, path, certificate, steps, courses: this.home.kind === 'ready' ? this.home.value.courses : [] }, {
      seeCourse: (other, origin) => {
        this.closePath();
        this.openCourse(other, origin);
      },
      seeCourses: () => this.goTo(COURSES),
    });
  }

  /** The title of a course, which may come in another language than the page. */
  private named({ title, language }: Pick<OpenCourse, 'title' | 'language'>): TemplateResult {
    return html`<span lang=${language ?? nothing}>${title}</span>`;
  }

  private walkWays(course: AcademyCourse): WalkWays {
    return {
      open: (article, row) => this.openArticle(article, row),
      take: (origin) => this.openExam(course, origin),
      certificate: (origin) => this.seeCertificate(course.id, course.title, origin),
    };
  }

  private receiverOf(certified: { readonly id: string }): Receiver {
    const academy = this.home.kind === 'ready' ? this.home.value.name : null;
    return { academyName: academy ?? this.productName ?? this.t('academy.title'), name: this.earned.find(({ id, annulledAt }) => id === certified.id && annulledAt === null)?.name ?? undefined };
  }

  private renderReceives(course: AcademyCourse): TemplateResult | typeof nothing {
    return course.givesCertificate ? renderReceives(this, course, this.receiverOf(course), this.walkWays(course).certificate) : nothing;
  }

  /** The way to where they were: the course, what they searched for, the page of the menu, or else the topic of the article. */
  private placeOf(): Crumbs['place'] {
    const back = (name: string, language?: string): Crumbs['place'] => ({ name, language, go: () => this.closeArticle() });
    if (this.course !== undefined) return back(this.course.title, this.course.language);
    if (this.learningPath !== undefined) return back(this.learningPath.title, this.learningPath.language);
    if (answeredOf(this.results) !== undefined) return back(this.t('academy.results'));
    if (this.list !== undefined) return back(this.nameOf(this.list));
    const { section } = this.reader;
    return section === null ? undefined : { name: section.label ?? this.t('academy.other'), go: () => this.seeTopic(section) };
  }

  private renderArticle(article: OpenArticle): TemplateResult {
    const walk = this.walkOf(article.id);
    const current = walk === undefined ? html`<span lang=${article.language ?? nothing}>${article.title ?? this.t('articles.view')}</span>` : this.t('academy.step', { step: String(walk.at + 1) });
    const steps = walk === undefined ? 0 : walk.course.articles.length + (walk.course.exam === null ? 0 : 1);
    const { number, minutes } = article.body.kind === 'ready' ? article.body : {};
    if (this.isCover) return this.renderCoverArticle(article, walk);
    const aside = walk === undefined ? this.renderOthers(article.id) : this.renderSide(walk.course, article.id);
    return html`<div class="reading-page">
      <div class="view article-view reading ${aside === nothing ? '' : 'with-aside'}">
        <div class="reading-main">
          <div class="reading-head">
            <div>${renderCrumbs(this, { home: () => this.goHome(), place: this.placeOf(), current })} ${this.renderNote()}</div>
            <div class="reading-about">
              ${walk === undefined ? nothing : html`<p class="step-count" part="step-count">${this.t('academy.stepOf', { step: String(walk.at + 1), count: String(steps) })}</p>`}
              ${minutes === undefined ? nothing : html`<p class="length" part="article-length">${clock('')}${timeOf(this, minutes)}</p>`}
            </div>
          </div>
          ${this.reader.completion?.updated === true ? html`<p class="updated" part="updated">${info('')}${this.t('academy.updated')}</p>` : nothing}
          ${renderArticleCard(this, this.reader, article)}
          ${number === undefined ? nothing : walk === undefined ? this.renderClosing(article, number) : this.renderStepEnd(article, walk.course)}
        </div>
        ${aside}
      </div>
      ${number === undefined || walk === undefined ? nothing : this.renderBar(article, number, walk)}
    </div>`;
  }

  /** ADR-0186: in a portal the course is over its article, and its content beside the video, or beside the words where there is none. Outside a course, the others of its topic are. */
  private renderCoverArticle(article: OpenArticle, walk: Walk | undefined): TemplateResult {
    const { number, minutes, video, document, screen } = article.body.kind === 'ready' ? article.body : {};
    const headings = document === undefined ? undefined : outlineOf(document);
    const [hasVideo, isRead] = [video !== undefined && video !== null, number !== undefined];
    const content = walk === undefined ? undefined : (titled: boolean) => renderCourseContent(this, { ...walk, folds: this.folds }, this.contentWays(walk.course), titled);
    const beside = content === undefined ? undefined : { content, tab: this.videoTab, choose: (tab: VideoTab) => this.chooseTab(tab) };
    const index = headings === undefined ? nothing : renderOutline(this, article.id, article.language, headings, this.outline);
    const others = content === undefined ? this.renderOthers(article.id) : nothing;
    const sheet = content === undefined ? nothing : renderSteps(this, { open: this.stepsOpen, toggle: () => (this.stepsOpen = !this.stepsOpen), content: () => content(true) }, () => renderTextSize(this));
    const besides = content === undefined ? [index, others] : hasVideo || !isRead ? [] : [content(true), index];
    const aside = besides.every((part) => part === nothing) ? nothing : html`<div class="reading-aside">${besides}</div>`;
    return html`<div class="reading-page">
      ${walk === undefined ? nothing : renderCourseStrip(this, walk.course, walk.at, { see: () => this.closeArticle(), leave: () => (this.stepsOpen = false), steps: sheet })}
      <div class=${classMap({ view: true, 'article-view': true, reading: true, 'with-aside': aside !== nothing, 'with-video': hasVideo })}>
        <div class="reading-main">
          ${walk === undefined ? renderCrumbs(this, { home: () => this.goHome(), place: this.placeOf(), current: html`<span lang=${article.language ?? nothing}>${article.title ?? this.t('articles.view')}</span>` }) : nothing}
          ${this.reader.completion?.updated === true ? html`<p class="updated" part="updated">${info('')}${this.t('academy.updated')}</p>` : nothing}
          ${renderArticleCard(this, this.reader, article, {
            about: minutes === undefined ? nothing : renderLength(this, { minutes, hasVideo }),
            note: this.renderNotes(walk !== undefined && isRead && this.pending === 'read'),
            headings,
            after: screen ? renderScreen(this, screen) : nothing,
            beside: (played) => renderBesideVideo(this, played, { expanded: this.videoExpanded, toggle: () => this.toggleVideo() }, beside),
          })}
          ${number === undefined ? nothing : walk === undefined ? this.renderClosing(article, number) : this.renderStepEnd(article, walk.course)}
        </div>
        ${aside}
      </div>
      ${number === undefined || walk === undefined ? nothing : this.renderBar(article, number, walk)}
    </div>`;
  }

  private contentWays(course: AcademyCourse): ContentWays {
    return {
      open: (article, origin) => this.openArticle(article, origin),
      take: (origin) => this.openCourseExam(course, origin),
      fold: (section, open) => (this.folds = new Map(this.folds).set(section, open)),
    };
  }

  private chooseTab(tab: VideoTab): Promise<boolean> {
    this.videoTab = tab;
    return this.updateComplete;
  }

  private toggleVideo(): Promise<boolean> {
    this.videoExpanded = !this.videoExpanded;
    keepVideoExpanded(this.videoExpanded);
    return this.updateComplete;
  }

  private renderSide(course: AcademyCourse, articleId: string): TemplateResult {
    return renderCourseCard(this, {
      course,
      articleId,
      see: () => this.closeArticle(),
      open: (article) => this.openArticle(article),
      take: (origin) => this.openCourseExam(course, origin),
    });
  }

  private renderOthers(articleId: string): TemplateResult | typeof nothing {
    const { section } = this.reader;
    const content = this.listed(articleId) ?? (this.more?.articleId === articleId && this.more.content.kind === 'ready' ? this.more.content.value : undefined);
    if (section === null || content === undefined) return nothing;
    const label = content.label ?? this.t('academy.other');
    return renderMore(this, content, articleId, label, (article, row) => this.openArticle(article, row), () => this.seeTopic(content));
  }

  private renderExam(exam: OpenExam): TemplateResult {
    return renderExam(this, this.exams, exam, {
      home: () => this.goHome(),
      back: () => this.closeExam(),
      review: (article) => this.openArticle(article),
      certificate: (origin) => this.seeCertificate(exam.id, exam.title, origin),
      onwards: (second) => this.renderNext(exam.id, second),
    });
  }

  private renderCertificate(certificate: OpenCertificate): TemplateResult {
    const { content, title } = certificate;
    const crumbs = renderCrumbs(this, {
      home: () => {
        this.closeCertificate();
        this.goHome();
      },
      place: this.placeUnder(),
      current: content.kind === 'ready' ? content.value.title : title,
    });
    return renderCertificate(this, this.certificates, certificate, crumbs);
  }

  /** What the open certificate was opened from, which is the way back to it: the exam, the article, the course, what they searched for or the page of the menu. */
  private placeUnder(): Crumbs['place'] {
    const back = (name: string, language?: string): Crumbs['place'] => ({ name, language, go: () => this.closeCertificate() });
    const [{ open: exam }, { open: article }] = [this.exams, this.reader];
    if (exam !== undefined) return back(this.t('academy.exam'));
    if (article !== undefined) return back(article.title ?? this.t('articles.view'), article.language);
    if (this.course !== undefined) return back(this.course.title, this.course.language);
    if (this.learningPath !== undefined) return back(this.learningPath.title, this.learningPath.language);
    if (answeredOf(this.results) !== undefined) return back(this.t('academy.results'));
    return this.list === undefined ? undefined : back(this.nameOf(this.list));
  }

  /** Neither answer weighs more than the other; the one given carries a mark and can be changed. */
  private renderQuestion(): TemplateResult {
    const { answered } = this.reader;
    const answer = (resolved: boolean, part: string, key: AcademyKey): TemplateResult =>
      html`<button type="button" class="secondary" part=${part} aria-pressed=${answered === resolved ? 'true' : 'false'} @click=${() => this.reader.answer(resolved)}>
        ${answered === resolved ? check('') : nothing}${this.t(key)}
      </button>`;
    return html`<section class="card question" part="article-question" aria-labelledby="question-title">
      <h3 id="question-title">${this.t('academy.question')}</h3>
      <div class="question-actions">${answer(true, 'article-resolved', 'academy.yes')} ${answer(false, 'article-unresolved', 'academy.no')}</div>
      <p class="found" part="thanks" role="status">${answered === undefined ? nothing : this.t('academy.thanks')}</p>
    </section>`;
  }

  /** What is left to do with the open article: «Marcar como leído», the exam that completes it first (§6), or nothing. */
  private get pending(): 'exam' | 'read' | undefined {
    const { completion, exam } = this.reader;
    if (isDue(exam) && completion === null) return 'exam';
    return completion === null || completion.updated ? 'read' : undefined;
  }

  private renderCompleted(): TemplateResult {
    return html`<p class="completed" part="completed" role="status" tabindex="-1">${this.completedText === undefined ? nothing : html`${check('')}${this.completedText}`}</p>`;
  }

  /** The exam and the certificate of an article that was completed or passed. Whoever had completed it before it had an exam may take it. */
  private renderExtras(article: OpenArticle): TemplateResult | typeof nothing {
    const { exam, givesCertificate } = this.reader;
    if (isDue(exam)) return this.pending === 'exam' ? nothing : renderExamOffer(this, exam, givesCertificate, 'secondary', (origin) => this.openExam(article, origin));
    return givesCertificate && exam !== null ? renderSeeCertificate(this, 'secondary', (origin) => this.seeCertificate(article.id, article.title ?? '', origin)) : nothing;
  }

  /**
   * The card that closes an article read outside a course (ADR-0170 §5): whether it helped and, beside it, «Marcar como leído», with who sees it said before anything is kept (§10), or the exam that
   * completes it (§6), and its certificate (§7).
   */
  private renderClosing(article: OpenArticle, number: number): TemplateResult {
    const { exam, givesCertificate } = this.reader;
    return html`<div class="card closing" part="closing">
      ${this.renderQuestion()}
      <div class="completion" part="completion">
        ${this.renderCompleted()} ${this.pending === 'read' ? html`<div class="due">${this.renderDue(article, number, false)}</div>` : nothing}
        ${this.pending === 'exam' && isDue(exam) ? renderExamOffer(this, exam, givesCertificate, 'action', (origin) => this.openExam(article, origin)) : this.renderExtras(article)}
      </div>
    </div>`;
  }

  /** What stays in the page at the end of an article of a course: that it was completed, its certificate, and that the course is finished, with the way to its certificate. */
  private renderStepEnd(article: OpenArticle, course: AcademyCourse): TemplateResult {
    const finished = course.finishedAt !== null;
    const extras = this.renderExtras(article);
    const certificate = finished && course.givesCertificate ? renderSeeCertificate(this, 'secondary', (origin) => this.seeCertificate(course.id, course.title, origin), 'academy.seeCourseCertificate') : nothing;
    const empty = this.completedText === undefined && extras === nothing && !finished;
    return html`<div class=${empty ? 'completion bare' : 'card completion'} part="completion">
      ${this.renderCompleted()} ${extras}
      <p class="course-done" part="course-done" role="status">${finished ? withTitle(this, 'academy.courseDone', 'course', course.title, course.language) : nothing}</p>
      ${certificate}
    </div>`;
  }

  /** The foot of an article of a course: whether it helped, and the one button that goes on. Where the academy is narrow the question closes the article and only the button stays. */
  private renderBar(article: OpenArticle, number: number, { course, at }: { readonly course: AcademyCourse; readonly at: number }): TemplateResult {
    const { exam, givesCertificate } = this.reader;
    const { pending } = this;
    return html`<div class="read-foot" part="read-bar">
      ${this.renderQuestion()}
      <div class="read-actions" part="read-actions">
        ${this.renderPrevious(course.articles[at - 1])}
        ${pending === 'read'
          ? this.renderDue(article, number, true)
          : pending === 'exam' && isDue(exam)
            ? html`<button type="button" class="action" part="take-exam" aria-describedby="exam-takes" @click=${(event: Event) => this.openExam(article, event.currentTarget as Element)}>${this.t('academy.takeExam')}</button>
                <p class="note" id="exam-takes">${aboutExam(this, exam)} ${givesCertificate ? this.t('academy.examCertificate') : nothing}</p>`
            : html`<button type="button" class="action" part="read-next" @click=${(event: Event) => this.stepOn(course, at, event.currentTarget as Element)}>
                ${this.t(this.barLabel(course))}${chevron('')}
              </button>`}
      </div>
    </div>`;
  }

  /** To the article before this one in the course, whether it was completed or not. Part `read-previous`. */
  private renderPrevious(article: AcademyArticle | undefined): TemplateResult | typeof nothing {
    if (article === undefined) return nothing;
    return html`<button type="button" class="secondary read-previous" part="read-previous" @click=${(event: Event) => this.openArticle(article, event.currentTarget as Element)}>
      ${back('')}<span class="visually-hidden word">${this.t('academy.previousStep')}</span> <span class="visually-hidden" lang=${article.language}>${article.title}</span>
    </button>`;
  }

  private barLabel(course: AcademyCourse): AcademyKey {
    if (course.finishedAt === null) return 'academy.courseContinue';
    const onward = this.onwardInPath(course);
    if (onward === undefined) return 'academy.backToCourse';
    return onward.next === undefined ? 'academy.backToPath' : 'academy.nextPathCourse';
  }

  private get completedText(): string | undefined {
    const { completion, exam } = this.reader;
    if (exam !== null && exam.passedAt !== null) return this.t('academy.passedOn', { date: formatDay(exam.passedAt, this.language) });
    return completion === null ? undefined : this.t('academy.completedOn', { date: formatDay(completion.completedAt, this.language) });
  }

  /** What says that an article was read, or in a portal that its video was watched. `goesOn`: it leads to the next step of its course too. */
  private renderDue({ id: articleId, body }: OpenArticle, number: number, goesOn: boolean): TemplateResult {
    const watched = this.isCover && body.kind === 'ready' && body.video !== null;
    const label: AcademyKey = goesOn ? (watched ? 'academy.watchedAndGo' : 'academy.completeAndGo') : watched ? 'academy.watched' : 'academy.complete';
    const sent = this.completing?.articleId === articleId ? this.completing : undefined;
    return html`<button
        type="button"
        class="action"
        part="complete"
        aria-describedby="complete-note"
        aria-disabled=${sent !== undefined && sent.reason === undefined ? 'true' : 'false'}
        @click=${() => void this.complete(articleId, number)}
      >
        ${this.t(label)}${this.isCover && goesOn ? chevron('') : nothing}
      </button>
      <p id="complete-note" class="note" part="complete-note">${this.t('academy.completeNote')}</p>
      ${sent?.reason === undefined ? nothing : html`<p class="field-error" part="complete-error" role="alert">${this.t(sent.reason)}</p>`}`;
  }

  /**
   * Where the course goes from this article, or from its exam. Completing the article comes first and does not block: until then what follows is the `second` action. A finished course leads to
   * its certificate, which its exam offers by itself.
   */
  private renderNext(id: string, second: boolean): TemplateResult | typeof nothing {
    const course = this.course?.content.kind === 'ready' ? this.course.content.value : undefined;
    const at = course?.articles.findIndex((article) => article.id === id) ?? -1;
    if (course === undefined || (at === -1 && course.id !== id)) return nothing;
    const finished = course.finishedAt !== null;
    const next = finished ? undefined : nextOf(course.articles, at);
    const weight = second ? 'secondary' : 'action';
    const certified = finished && at !== -1 && course.givesCertificate;
    const along = this.renderOnwardInPath(course, weight);
    const then = along === nothing ? weight : 'secondary';
    const onwards = (name: TemplateResult, open: (origin: Element) => void): TemplateResult =>
      html`<button type="button" class=${weight} part="next" @click=${(event: Event) => open(event.currentTarget as Element)}><span>${this.t('academy.next')} ${name}</span></button>`;
    return html`<p class="course-done" part="course-done" role="status">${finished ? withTitle(this, 'academy.courseDone', 'course', course.title, course.language) : nothing}</p>
      ${next === undefined ? nothing : onwards(html`<span lang=${next.language}>${next.title}</span> ${renderLanguage(this, next.language)}`, (origin) => this.openArticle(next, origin))}
      ${finished || next !== undefined || at === -1 || !isDue(course.exam) ? nothing : onwards(html`${this.t('academy.courseExam')}`, (origin) => this.openCourseExam(course, origin))}
      ${along}
      ${certified ? renderSeeCertificate(this, then, (origin) => this.seeCertificate(course.id, course.title, origin), 'academy.seeCourseCertificate') : nothing}
      ${finished ? html`<button type="button" class=${certified ? 'secondary' : then} part="to-course" @click=${() => (at === -1 ? this.closeExam() : this.closeArticle())}>${withTitle(this, 'academy.backTo', 'place', course.title, course.language)}</button>` : nothing}`;
  }

  /** From an article of the course to its exam, which lies over the course. */
  private openCourseExam(course: AcademyCourse, origin: Element | null): void {
    this.stepsOpen = false;
    this.articleId = undefined;
    this.reader.close();
    this.openExam(course, origin ?? undefined);
  }
}

if (!customElements.get('tasuke-academy')) customElements.define('tasuke-academy', TasukeAcademy);

declare global {
  interface HTMLElementTagNameMap {
    'tasuke-academy': TasukeAcademy;
  }
}
